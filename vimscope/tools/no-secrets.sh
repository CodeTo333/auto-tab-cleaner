#!/usr/bin/env bash
# Refuses a commit that would add a secret: the supporter private key (or
# any private JWK / PEM key), a GitHub token, or a key file.
# Run by .git/hooks/pre-commit (install it with: vimscope/tools/no-secrets.sh --install).
# Checks only what's staged, and only the lines being added.
set -euo pipefail

root=$(git rev-parse --show-toplevel)

if [[ "${1:-}" == "--install" ]]; then
  hook="$(git rev-parse --git-path hooks)/pre-commit"
  if [[ -e "$hook" ]] && ! grep -q "no-secrets.sh" "$hook"; then
    echo "There's already a pre-commit hook at $hook — add this line to it yourself:" >&2
    echo '  "$(git rev-parse --show-toplevel)/vimscope/tools/no-secrets.sh"' >&2
    exit 1
  fi
  printf '#!/usr/bin/env bash\nexec "$(git rev-parse --show-toplevel)/vimscope/tools/no-secrets.sh"\n' > "$hook"
  chmod +x "$hook"
  echo "Installed: $hook"
  exit 0
fi

problems=()

# 1. Files that are keys by their name.
while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  case "$f" in
    *.jwk | *.pem | *.p12 | *.pfx | *.key | *id_rsa* | *id_ed25519* | *.env | */.env | .env | *.dev.vars | *private*.json)
      problems+=("$f: a key or secrets file by its name") ;;
  esac
done < <(git diff --cached --name-only --diff-filter=ACMR)

# 2. Lines being added that hold a secret.
added=$(git diff --cached -U0 --diff-filter=ACMR --no-color | grep -E '^\+' | grep -vE '^\+\+\+ ' || true)
check() { # pattern, what
  if grep -qE -- "$1" <<<"$added"; then problems+=("$2"); fi
}
# A private JWK: its "d" (the private part; 43 characters for P-256),
# as JSON or as a JS object.
check "[\"']?\\bd[\"']?[[:space:]]*:[[:space:]]*[\"'][A-Za-z0-9_-]{40,}[\"']" 'a private JWK ("d": …) — the supporter private key?'
check '-----BEGIN ([A-Z]+ )?PRIVATE KEY-----' 'a PEM private key'
check '\bgh[pousr]_[A-Za-z0-9]{36,}' 'a GitHub token (ghp_/gho_/ghu_/ghs_/ghr_…)'
check '\bgithub_pat_[A-Za-z0-9_]{50,}' 'a fine-grained GitHub token (github_pat_…)'
check '\bVS1\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}' "a supporter key (VS1.…) — it has the buyer's email"

# 3. The real supporter private key's own "d", in any form at all.
priv="${VIMSCOPE_SUPPORTER_KEY:-$HOME/.config/vimscope/supporter-private.jwk}"
if [[ -r "$priv" ]]; then
  d=$(grep -oE '"d"[[:space:]]*:[[:space:]]*"[^"]+"' "$priv" | sed -E 's/.*"([^"]+)"$/\1/' || true)
  if [[ -n "$d" ]] && grep -qF -- "$d" <<<"$added"; then problems+=("THE supporter private key itself ($priv)"); fi
fi

if ((${#problems[@]})); then
  echo "Commit refused — it would add a secret:" >&2
  printf '  - %s\n' "${problems[@]}" >&2
  echo "Unstage it (git restore --staged <file>) or take it out. If it's truly not a secret: git commit --no-verify." >&2
  exit 1
fi

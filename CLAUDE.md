# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

---

## Purpose

This is a personal knowledge base maintained by an LLM and browsed in Obsidian. The goal is to accumulate, synthesize, and cross-reference personal knowledge over time — not just retrieve raw sources. The LLM writes and maintains the wiki; the human curates sources and asks questions.

---

## Directory Layout

```
raw/          # immutable source documents — never modify these
  assets/     # locally downloaded images referenced by raw sources
wiki/         # all LLM-maintained pages live here
  index.md    # catalog of every wiki page
  log.md      # append-only chronological record of operations
<project>/    # side coding projects (e.g. auto-tab-cleaner/, pay2win/, vimscope/)
```

### Side projects live here, not in `~/projs/`

Coding projects done in Claude Code — extensions, apps, scripts, anything
that isn't wiki content — belong as plain subdirectories directly under this
repo (`~/projs/claudeProjs/<project>/`), not as siblings of it under
`~/projs/`. They are committed into this same git repo as normal
subdirectories — no nested `.git`, no submodules. `auto-tab-cleaner/` and
`pay2win/` follow this pattern; treat any new project the same way unless
told otherwise.

**Exception: `treeMe/`** is its own git repo (private, `CodeTo333/treeMe` on
GitHub), kept in this folder but listed in `.gitignore`. Run git for it inside
`treeMe/`; commits here never include it.

---

## Wiki Conventions

### Frontmatter
Every wiki page (except index.md and log.md) starts with YAML frontmatter:

```yaml
---
title: Page Title
type: <type>          # see Page Types below
tags: []
sources: []           # raw filenames this page draws from
updated: YYYY-MM-DD
---
```

### Linking
- Use Obsidian wikilinks: `[[Page Title]]` for all cross-references.
- Link liberally — every named concept, person, or source that has its own page should be linked on first mention in a section.
- If a concept deserves its own page but doesn't have one yet, link it anyway; it will show as an orphan in Obsidian's graph view and signal a gap.

### Page Types
| Type | Purpose |
|------|---------|
| `source` | Summary and key takeaways from a single raw source |
| `person` | Someone relevant to the knowledge base |
| `concept` | A recurring idea, framework, or theme |
| `self` | First-person pages: values, goals, health, psychology, personality |
| `synthesis` | Cross-source analysis, comparisons, or answers to specific questions |

---

## Operations

### Ingest a new source
1. Read the source file from `raw/`.
2. Discuss key takeaways with the user.
3. Create a `source` page in `wiki/` with a summary, key points, and notable quotes.
4. Update or create any `person`, `concept`, or `self` pages touched by the source.
5. Update `wiki/index.md` with the new page(s).
6. Append an entry to `wiki/log.md`:
   ```
   ## [YYYY-MM-DD] ingest | <Source Title>
   Pages created/updated: ...
   ```

### Answer a query
1. Read `wiki/index.md` to find relevant pages.
2. Read those pages and synthesize an answer with `[[wikilink]]` citations.
3. If the answer is non-trivial, offer to file it as a `synthesis` page in the wiki.
4. If filed, update `wiki/index.md` and append to `wiki/log.md`:
   ```
   ## [YYYY-MM-DD] query | <Question Summary>
   Filed as: [[Page Title]]
   ```

### Lint the wiki
Check for:
- Pages in the index with broken or missing wikilinks
- Concepts mentioned across multiple pages but lacking their own page
- `self` pages that may conflict with newer source summaries
- Orphan pages (no inbound links) — flag them in the log
- Gaps: important topics in sources that were never filed

Append a lint summary to `wiki/log.md`:
```
## [YYYY-MM-DD] lint
Findings: ...
```

---

## Index Format

`wiki/index.md` is a catalog, not a wiki page. Format:

```markdown
# Wiki Index

## Self
- [[Page Title]] — one-line description

## People
- [[Page Title]] — one-line description

## Concepts
- [[Page Title]] — one-line description

## Sources
- [[Page Title]] — one-line description (original file: `raw/filename`)

## Synthesis
- [[Page Title]] — one-line description
```

---

## Log Format

`wiki/log.md` is append-only. Newest entries at the bottom. Each entry header follows:
```
## [YYYY-MM-DD] <operation> | <title>
```
This makes it greppable: `grep "^## \[" wiki/log.md | tail -10`

---

## Notes for LLM Agents

- When the user says "ingest", follow the Ingest operation above.
- When the user says "lint" or "health check", follow the Lint operation.
- Raw files are read-only. Never modify anything in `raw/`.
- The wiki is the artifact. Prefer updating existing pages over creating new ones unless a page genuinely doesn't exist yet.
- This wiki is used across multiple LLM providers. Do not assume prior conversation history. Use `wiki/log.md` to understand what has been done recently.

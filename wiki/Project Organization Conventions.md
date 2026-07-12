---
title: Project Organization Conventions
type: concept
tags: [workflow, claude-code]
sources: []
updated: 2026-07-12
---

Coding projects done with Claude Code (extensions, apps, scripts — anything
that isn't wiki content) live as plain subdirectories directly inside this
repo, `~/projs/claudeProjs/<project>/`, not as siblings of it under
`~/projs/`.

## Rules

- Each project is a plain subdirectory, not a nested git repo — no `.git`,
  no submodules. Everything commits into the single `claudeProjs` repo.
- The repo root hosts both the knowledge base (`raw/`, `wiki/`) and these
  side projects side by side.

## Known projects following this pattern

- `auto-tab-cleaner/` — browser extension
- `pay2win/` — web app
- `vimscope/` — vim-motion tab & bookmark manager browser extension (see its
  own `DESIGN.md` for the full spec; not itself a wiki page since it's
  project code, not knowledge-base content)

## Why

Keeps all Claude-Code-assisted work discoverable and version-controlled in
one place instead of scattered across `~/projs/`, and avoids the overhead of
managing many small git repos for what are mostly personal/experimental
projects.

# treeMe — plan

A dependency-based todo app. Notes are sticky notes (title / todo / body, all
markdown) linked by **dependencies**. Trees are views over that graph, navigable
with vim motions. Web first, desktop (Tauri overlay) later.

---

## 1. Stack

| Concern | Choice |
|---|---|
| App | Vite + React + TypeScript + Tailwind |
| State | Zustand (vim keymap can read/write outside React) |
| Storage | IndexedDB via Dexie behind a `Repository` interface (swap for SQLite / md files under Tauri) |
| Markdown render | react-markdown + remark-gfm (task-list checkboxes) |
| Markdown edit | CodeMirror 6 + @replit/codemirror-vim |
| Tree view | React Flow for pan/zoom/edges; **layout computed by us** |
| Graph view | react-force-graph-2d |
| Tests | Vitest on `src/core` |
| Desktop (later) | Tauri: global hotkey + transparent always-on-top window |

**Rule:** all logic lives in `src/core/` as pure TypeScript (graph index, tag
inheritance, status, cycles, query engine, layout, vim navigation). React only
renders what core computes.

## 2. Data model

Only dependencies are stored; **afters are always derived** (reverse index).

```ts
Note {
  id, title, todo, body          // markdown
  tags: TagId[]                  // own tags only; inherited tags are derived
  status: 'open' | 'done'
  completion?: 'normal' | 'exception'
  completedAt?, createdAt, updatedAt
  dependencyGroups: DependencyGroup[]   // usually 0 or 1
}
DependencyGroup { id, label?, deps: { noteId, viaGroup? }[] }  // note unlocks when ANY group is all done
Tag { id, name, parentIds: TagId[] }   // tag hierarchy (DAG): #skills > #photoshop
Context { id, name, query, viewType, direction, cursor, focusRoot?, stack: NoteId[], lastVisited }
```

- **OR dependencies** = multiple `dependencyGroups`.
- **`viaGroup`**: "Pick up two jobs" depends on "Find apartments in NYC" only
  when the apartment was reached through the `no-offer` group.

## 3. Core rules

- **Status**: a note is *available* when it has no groups or some group's deps
  are all done; otherwise *blocked*. Done notes (normal or exception) count as
  done for their dependents.
- **Completing a blocked note** prompts:
  - **Complete as exception**: done now, upstream left open. Example: you were
    gifted $2k, so "Save $1,500" is done even though "Get a job" isn't. Shown
    with an exception badge.
  - **Complete upstream too**: marks every open upstream note done (follows each
    note's satisfied group, else its first group).
- **Tag inheritance flows toward dependencies**: a note's effective tags are its
  own tags ∪ the effective tags of every note that depends on it (transitively),
  without duplicates. So tag the most downstream note (the one nothing depends
  on, e.g. "Photoshop editing" or "Adopt a dog") and everything it depends on
  inherits that tag. This rule doesn't care which direction you view the notes
  in. No per-link exceptions: to
  exclude an upstream tree, query it out (`#dogs && not #animals`).
- **Tag hierarchy**: `#skills` matches notes tagged with `#skills` or any
  descendant tag.
- **Loops: warn and allow.** Adding a dependency that closes a loop shows the
  loop path and asks to confirm. All algorithms are loop-safe: strongly
  connected components (SCCs) are computed for inheritance and layout. Notes in
  a loop share inherited tags, and layout breaks back-edges and draws them
  highlighted.

## 4. Queries and filtered views

- Syntax:
  - Tags: `#tag`. Words/`"phrases"` search title/todo/body and tag names
    (so `money` also finds `#money` notes).
  - Tags are forgiving (`resolveTags` in `core/tags.ts`): an exact name means
    that tag; otherwise every tag starting with what was typed, else every tag
    containing it, else the closest misspellings (1 typo, 2 from 5 letters,
    swapped letters count as one) or names with its letters in order when
    most of the name was typed. `#jpan` → `#japan`, `#phtshp` → `#photoshop`.
    That's the **Standard** mode of Settings → Tag matching (`t`;
    localStorage `treeme.tagMatch`). **Exact** takes only exact names (the
    old behaviour). **Loose** also takes letters in order from just 2 letters
    (`#jp` → `#japan`), and 3 typos on names of 8+ letters; every
    letters-in-order match counts the same, so `#ps` finds `#photoshop` and
    `#projects`.
    The filter, search and palette boxes say how a loose `#word` was read
    ("#jpan → #japan", or "no tag like #zzzz"), and `#` autocomplete offers
    the same matches.
  - AND: space, `&&` or `and`.
  - OR: `||` or `or`.
  - NOT: `not`, `!` or a leading `-`.
  - Parentheses group terms.
  - Status filters: `is:open`, `is:done`, `is:blocked`, `is:available`, `is:exception`.
- Evaluated against effective tags + tag hierarchy.
- A filtered view shows only the matching notes and the links between them.
  Roots are the matching notes with no matching dependency. Hidden
  intermediates get a dashed "indirect" edge.
- Completed notes are hidden by default; **`.`** toggles them in every view. When
  hidden, the afters of a done root become roots, so the left edge is what you
  can do next.
- **Tag autocomplete** in every query/search input: typing `#` lists all tags
  (with their hierarchy path, e.g. `skills › photoshop`). Typing more filters
  them (prefix matches first, then substring), so `#photosh` → `#photoshop`.
  `Tab`/`Enter` fills the tag in; `Ctrl+N`/`Ctrl+P` or the arrow keys move
  through the list. The matching logic lives in core (`tagSuggestions(input,
  caret)` → `{ range, tags }`) so the desktop overlay reuses it.
- **Quick search / command palette** (`Ctrl+K`, or `/` in nav mode): fuzzy
  search by title/text/tags and act on the result: jump to it, complete it
  (with the exception prompt), edit it. Example: `#tattoo save` finds "Save up
  $1,500".

## 5. Layout

- Layer = 0 for roots, else 1 + the deepest visible dependency (longest path,
  computed on the SCC-condensed graph).
- Order within a layer: barycenter heuristic to reduce crossings. The order is
  deterministic so `j`/`k` are stable.
- A note with several parents is drawn once.
- **Direction toggle**: there is only one kind of tree. "Flow" and
  "goal/project" are two ways of viewing the same connected notes, never a
  property of the data:
  - **Flow**: roots = no dependencies, children = afters.
  - **Goal/project**: roots = no afters, children = dependencies.
- **Isolate tree**: show only the tree containing a chosen note (as drawn
  under the current filter, counting completed notes so hiding a done root
  doesn't split it). Header chip shows it; ✕ clears it.
- **Viewport follows the selection**: flipping direction, changing the filter
  or isolating keeps the selected note centered if it's still shown.
- **Focus + reverse** (`f`, or Focus in the editor): show only a note and
  everything it depends on, transitively (`dependencySubtree` in
  `core/graph.ts`), so it's the root of its own tree; `r` flips which end is
  on the left (Goal: the focused note left; Flow: its starting points left).
  The filter, isolate, marked-only and `.` still apply inside it. `f` on
  another note re-focuses there; `f` on the focused note (or the green header
  chip's ✕) shows everything again. View state only.
- **Focus in its tree only** (`gf`): the same, but only the focused note's own
  tree is trimmed, and marked notes in it stay too (marked when `gf` started
  or while it's on; unmarking one doesn't hide it again); every other tree and
  loose note stays shown (chip says
  "other trees shown"). `f` / `gf` switch between the two; `gf` on the focused
  note shows all.

## 5b. Edge routing around cards

An edge from column 1 to column 3 used to be a straight-ish curve, so it could
pass right through a card in column 2 and look as if that card (often a leaf)
linked to the note behind it. Now the columns stay, but edges never cross cards:

- **Placeholders (done):** every edge that spans more than one column becomes a
  chain of invisible placeholders, one per skipped column (as in Sugiyama
  layouts), in `computeLayout`. Cards are ordered and placed exactly as if
  there were no placeholders; then `routeThroughGaps` gives each placeholder
  the gap in its column nearest where the link comes in (above the first card,
  between two, or below the last), half a row from the cards, so the link runs
  through the 22px gap between rows. Routing costs no space unless links share
  a gap: then the cards below move down 0.15 rows per extra link.
  `layout.routes` keeps each placeholder's column and row; `RoutedEdge` draws
  the link curving into each gap, straight across the column, and on.
- **Leaves outside (done):** columns are ordered with the placeholders (fewer
  crossings), then `leavesOutside` keeps each column's cards with children and
  its passing links together, and moves every leaf to the top or bottom of the
  column (whichever side it was nearer), so a leaf never sits between lines
  that go on. Each link takes the gap its place in that order points to.
- **Tree layout setting** (Settings, `l` cycles; localStorage
  `treeme.layoutVersion`): pick how trees are drawn, `computeLayout(…, version)`.
  v1 Original (links straight card to card, may pass behind a card); v2 Links
  around cards (links take the nearest gap, cards where v1 puts them unless a gap needs more room);
  v3 Leaves on the outside; v3.1 Compact; v4 Straight long links (default).
- **v3.1 Compact:** v3's order and gap routing, but cards are placed with
  v4's two-way packing (`placeStraight` on cards only): each card moves up
  or down toward everything it links to and every column packs tight. v3's
  placement only ever pushed cards down, so a leaf (nothing to its right to
  pull it) was left where the first pass put it while the rest of its column
  slid away. Japan tree, goal: the driving permit went from 7 rows above Move
  to Japan to 1.5, and the tree from 15.2 rows tall to 9.0. Never taller
  than v3 (tested).
  **Versioning rule:** small tweaks to how trees are drawn go into the newest
  version (v4 for now); a big change in approach becomes a new version (v5,
  v6, …), and the older ones stay selectable.
- **v4 Straight long links:** a note whose nearest link skips columns (e.g. a
  flow root that only points two columns on) gets that link as a straight
  shot. Its placeholders are placed like cards (¾ row from a card, 0.4 from
  another link), and `placeStraight` repeatedly moves every column toward the
  rows of what it links to (a long link's pieces pull 8× on each other), then
  packs it as close to that as the spacing allows (weighted least squares, so
  cards move up as well as down and columns stay tight). Ordering adds
  `untangle`: every card tries every spot with its links' placeholders moved
  along, keeping moves that cut crossings (skipped above 120 items). Other
  long links take gaps as in v3, so chains that also link to the next column
  stay level. Photoshop tree in flow: Pick the best 6 photos tucks under
  Learn layer masks with a straight line to Edit dating profile photos.
- **Highlight the cursor's links** (Settings, `h`; on by default; localStorage
  `treeme.hoverLinks`): the card the cursor is on (h/j/k/l, gg, G, …) lights
  up its links, blue into it and green out of it by default (both colours can
  be changed in Settings; localStorage `treeme.linkColors`), drawn on top;
  every other link fades to 25%.
  The legend explains the colours while it's on.
- Navigation ignores placeholders (they're never in `layers`, `pos` or
  `trees`); `j`/`k` order is unchanged. Back edges (loops) aren't routed.
- Checked by `layout.test.ts` (no route point inside a card, both directions,
  completed shown and hidden), and in the browser by sampling every drawn link:
  4–6 links crossed a card before, 0 after (also with `zs`).
- **Fallback (future):** when either end of a link was dragged, the gaps no
  longer line up, so that link is drawn as a plain curve again and may cross
  a card. Later: bend it into the gutter between rows instead.

## 6. Vim navigation

`NavState { cursor, trail, siblingScope }`, computed over the layout output.

Movement follows the columns on screen. `h`/`l` always land in the neighbouring
column: the note you came from / child you last left, else a linked note in that
column, else the nearest note there (same tree first). A link that skips a column
(Cooking → Knife skills, which Omelette pushes two columns out) is never followed
directly. `j`/`k` walk the whole column across trees; `J`/`K` stay among notes that
share the cursor's parent.

| Key | Action |
|---|---|
| `l` | One column right (remembered child, else topmost child there, else nearest note) |
| `h` | One column left (trail, else a parent there, else nearest note) |
| `j` / `k` | Down/up the whole column, across trees |
| `J` / `K` | Down/up among notes with the same parent |
| `gg` / `G` | Top/bottom of the column |
| `H` / `L` | Leftmost / rightmost column of the cursor's tree (nearest note in height) |
| `]` / `[` | Cycle the leaves (notes with no children) of the cursor's tree in a clockwise ring (`leafRing` / `stepLeaves` in `core/nav.ts`): the top leaves column by column left to right (each column top to bottom), then the right edge top to bottom, then the bottom leaves right to left (each column bottom to top), and round. A leaf is a top leaf when nothing that goes on (a card with children, or a link passing through) sits above it in its column, else a bottom leaf; a column of only leaves is the right edge when it is the last one. Settings → "Count notes with nothing left before them as leaves" (`e`, on by default; `treeme.softLeaves`): a card whose links on are all dashed and pass only through completed hidden notes (`softLeaves` in `core/nav.ts`, e.g. Pass JLPT N4 via the finished N5) counts as a leaf. With it off, those cards' available border is drawn per "Available but not a leaf" (dashed blue, default; no blue; or the same blue; `treeme.softLeafLook`). `]` starts at the topmost leaf directly above the cursor, else in the nearest column to the right with a leaf above; `[` at the bottommost leaf directly below, else in the nearest column to the left with one below. From there both go on clockwise (`]` right along the top, `[` left along the bottom, up the left side, right along the top); the key that started the cycle steps forward and the other steps back. The store remembers the leaf it put the cursor on and which key started (`leafCycle`), so a leaf reached any other way starts afresh; takes a count |
| `}` / `{` | Cycle through the cards linked to the cursor's card, in a ring around it: `}` clockwise from the top right (right side top to bottom, then left side bottom to top), `{` counter-clockwise from the top left; after the last one it comes back to the card itself, then round again; takes a count. While cycling, the card it started on keeps a violet outline and its links stay lit (even with the highlight setting off), the link to the current card drawn thicker; a toast shows "Links of X: 3 / 7". While cycling, the first movement key (h/j/k/l, gg, G, H/L, n/N, …) or `Esc` only ends the cycle and leaves the cursor on the card it's on; the next press moves as usual. A click or search jump also ends it (`linkRing` / `stepRing` in `core/nav.ts`) |
| `gj` / `gk` | Next/previous tree (were `}` / `{`) |
| `Enter` | Edit |
| `x` | Toggle done |
| `X` | Delete the note (confirm dialog; `u` undoes) |
| `g1` / `g2` / `g3` / `g4` | Tree / Search / Tags / Graph tab (`gt`/`gT` cycle) |
| `gd` | Go to a note linked with `[[…]]`: a picker of the notes the cursor's note links to (→) and the ones linking to it (←, ⇄ both), filterable like the palette (§8) |
| `.` | Show/hide completed |
| `Space` | Hide the cursor's note for now (its spot stays empty, nothing moves); `.` never shows these |
| `(` / `)` | Bring back the last note hidden with Space / hide it again (steps back and forward through them). The cursor jumps to the note that came back, or stays put with Settings → "`(` keeps the cursor where it is" (`u`, localStorage `treeme.unhideStays`). The header "◌ N hidden ▾" dropdown lists every note hidden this session (newest first, rows stay put): tick / untick to hide / show, click a title to go there; show all, hide all again, clear shown |
| `/` | Tree tab: focus the filter box (Enter returns to the notes). Search tab: its box. Tags tab: tag search. `Ctrl+K` is the note search |
| `n` / `N` | Next / previous match of the last search: a `Ctrl+K` pick or a filter confirmed with Enter (Search tab: its query), wrapping, with an "x of y" toast |
| `gn` | New unlinked note (was `n`) |
| `v` | Cycle variant |
| `f` | Focus as root: only the cursor's note and what it depends on; `f` on the focused note shows all |
| `gf` | Focus as root in the cursor's tree only; other trees, loose notes and marked notes stay |
| `r` | Flip direction: Flow (starting points left) ⇄ Goal (end goals left) |
| `+` / `-` | Zoom in / out around the cursor (counts work) |

- Implemented in `core/nav.ts` over the layout (pure, tested); keys live in one
  table in `ui/keymap.ts` that drives handling, the `?` help screen and Settings.
- **Settings (`,`):** every binding in the table can be rebound (a single key, a
  sequence like `gx`, or a Ctrl key), unbound, or reset, one at a time or all.
  Rebinds are stored per binding id (default keys + tabs) in localStorage
  (`treeme.keys`); a binding that later also works in the Graph tab keeps its
  old id, so rebinds survive. Clashes in a shared tab (same keys, or one a prefix of the
  other) are flagged; clashes between untouched defaults are by design (a
  tab-specific key listed first wins). Keys inside overlays, dialogs and lists
  stay fixed.
- `Esc` leaves any text field (in CodeMirror: from vim normal mode) and hands
  the keyboard back to navigation.
- Navigation follows the computed layout, not dragged positions.

### Undo / redo
Every note change (complete, reopen, create, delete, link, unlink, edit,
tags) records before/after snapshots of the notes it touched. Typing bursts on
one note coalesce into one step. `u` / `Ctrl+R` in nav mode, `↶ ↷` in the
header (tooltips name the step), and a toast after completing says "u to undo".

### Dragging cards
Cards can be dragged; positions are stored as offsets from the computed spot,
per direction, in localStorage. "⟲ Reset layout" (or `=`) clears them.

## 7. Views

1. Blank/search: the tree view, but empty until a query (its own query, separate
   from the Tree tab's filter).
2. Tree: all trees with filters, direction, focus/reverse.
3. Graph (`g4`, `ui/GraphView.tsx`, react-force-graph-2d): the notes the Tree
   tab shows (same filter box, `.`, focus, isolate) as dots coloured by
   availability, pulled together by dependency lines (arrow toward what it
   unlocks in Flow, toward what it needs in Goal) and dashed violet `[[link]]`
   lines. `e` cycles lines: both (default) → dependencies only → links only
   (`treeme.graphEdges`). `h/j/k/l` go to the nearest dot that way on screen
   (`nearestThatWay` in `core/nav.ts`, within 60° of straight first); Enter /
   i / x / m / gd / o / a work as in the tree, `t` opens the note in the Tree
   tab, `zz` / `F` / `+` / `-` center, fit, zoom. Titles show when zoomed in,
   and always for the cursor's dot and its neighbours; the cursor's lines use
   the link highlight colours. Click a dot to select it, drag to move it; it
   fits to screen once the dots settle after the set changes.
4. Tag browser (hierarchy). Left: tags nested under their parents (a tag with two
   parents shows under both), with open/total counts of the notes `#tag` matches.
   Right: the tag's path, parents (un-nest ✕, "nest under…"), children and notes.
   Renaming keeps the tag's id, so notes and nesting follow; deleting strips it
   from notes and lifts its children to its parents. Tag edits are in undo history.
5. Context side panel (any view).

## 8. Backlinks

`[[Note title]]` or `[[Note title|shown text]]` in a note's title, todo or notes
(`core/links.ts`). Titles match ignoring case and extra spaces; when two notes
share a title the oldest wins.

- **Link index** (`buildLinkIndex`, store `links`): out-links, backlinks and
  missing targets per note, rebuilt with the graph.
- **Rendering:** a remark plugin turns links in text (not code) into violet
  links that go to the note; a link to a title no note has is grey and dashed,
  and clicking it makes that note. Works on cards (title, todo) and in the
  panel's preview.
- **Autocomplete:** typing `[[` in the todo / notes editors lists every other
  note's title; Enter / Tab picks (adds `]]`), Ctrl+J/K or arrows move
  (Ctrl+K only while the list is open; otherwise it's still the search).
- **In the editor:** links are violet (grey and dashed when missing);
  Ctrl+click (Cmd+click) follows one while a plain click places the caret to
  edit it, and `gd` in vim normal mode with the cursor on it follows it too
  (otherwise `gd` in the tree uses the note under the cursor).
- **Going to a hidden note:** a link, the `gd` picker or the search palette
  shows the note it goes to even when the filter, focus, isolate or Space
  would hide it (store `revealed`, with a toast); it stays until the view
  changes.
- **Panel:** a Links section lists "Links to" (with missing titles and a
  "+ make it" button) and "Linked from".
- **Cards:** a violet `⇄ n` chip counts the notes linked to or from it.
- **Renames:** when the title box loses focus after a rename, `[[Old title]]`
  links elsewhere become `[[New title]]` (shown text kept), as one undoable
  step with a toast. Skipped when another note still has the old title, or
  the new one is empty or taken.
- `gd` lists a note's links both ways (§6).

## 9. Context stacks

A Context = saved query/view + "registers" (cursor, focus, direction,
last-visited) + an ordered list of ordinary notes.

- Side panel: the stack joined into one markdown document. Checkboxes can be
  ticked there; reorder by drag or vim keys.
- Opening a context restores the exact view.

## 10. Variants (OR dependencies)

`1/2` badge on the note; `v` cycles the active group (view state, stored per
context). Layout uses only the active group. Notes reached only through an
inactive `viaGroup` are dimmed.

## 11. Folder layout

```
treeMe/
  src/core/    types graph scc inherit tags status cycles query/ (layout nav later) + *.test.ts
  src/data/    repository dexieRepo seed
  src/store/   zustand store
  src/ui/      components
```

## 11b. Marks, fit view, overlays

- **Marks:** `m` (or Shift+click) marks the cursor's note; marked cards get an amber
  border and ★. `M` (or the header chip) shows only marked notes, with the links
  between them bridged like any filter; `cm` clears marks. Marks live in this
  browser (localStorage), like card offsets.
- **Surround (`zs`):** the cursor's tree stays put and every other visible tree
  is moved around it in rings (right, bottom, left, top strips, biggest trees
  innermost; `core/arrange.ts`), then everything is fitted on screen. `zs` on the
  same tree (or ✕ on the header chip) goes back to the stack; on another tree it
  re-centers there. View state only. Navigation while it's on
  (`navigateSurround` in `core/nav.ts`): inside a tree every key works exactly as
  usual but stays in that tree; `h`/`j`/`k`/`l` off a tree's edge go to the nearest
  card in that direction on screen (lined-up cards preferred); `gj`/`gk` walk the
  trees from the middle outward. Those on-screen steps use where cards really
  are, dragged cards included.
- **Completing doesn't reshuffle:** with completed notes hidden, a note you
  complete disappears at once, but the layout keeps its spot (`withoutGhosts`
  in `core/layout.ts`): every other card, dragged cards and the `zs` ring stay
  exactly where they were. Links through it become dashed indirect links, `h`/`l`
  step across the hole, and the cursor moves to a neighbour (same tree first).
  The gap closes the next time the view changes (filter/search, tab,
  direction, isolate, marked-only); `.` `.` brings it back with everything else.
- **`.` keeps things put:** showing or hiding completed notes leaves dragged
  cards at the same spot on screen, and with `zs` leaves each ringed tree where
  it was, unless the notes appearing (or the trees growing) would now overlap
  them; only those move (dragged cards follow their tree, ringed trees are
  re-ringed around everything that stayed). `.` also remembers how everything
  sat the last time completed notes were shown / hidden and puts it back there
  first, so `.` `.` returns the exact same screen (a card dragged in between
  stays where it was dropped). Other view changes forget this and ring afresh.
- **Visual navigation setting** (Settings, `v`): makes the `zs` navigation rule
  the default everywhere: inside a tree keys work as usual; stepping off a
  tree's edge goes to the nearest card that way on screen, drags included.
  Stored in localStorage (`treeme.visualNav`).
- **Screen navigation setting** (Settings, `V`): h/j/k/l always go to the
  nearest card that way on screen, inside a tree too (score = distance along +
  2 × distance off to the side, drags and `zs` included), instead of following
  columns and links. `gg` / `G` go to the top / bottom of the column of cards
  lined up with the cursor on screen, across every tree. Other motions work
  as usual. Takes over from visual
  navigation while on. Stored in localStorage (`treeme.screenNav`).
- **Fit view:** `F` fits every visible card on screen; `zf` fits only the tree
  under the cursor (or under the mouse if there's no cursor).
- **Help (`?`) and the search syntax guide** scroll with `j`/`k`, `Ctrl+D`/`Ctrl+U`,
  `gg`/`G`, and have a search box (`/`). The guide ("syntax" next to the search
  box) holds the example searches; the Search tab itself is a blank canvas.
- **Ctrl+K palette and `#` tag lists:** `Ctrl+J`/`Ctrl+K` (also `Ctrl+N`/`Ctrl+P`,
  arrows) cycle the results.
- **Tags tab:** search box (`/`) filters tags by name, keeping parents for context.

## 11c. Counted loops (future)

Loops can be intentional: repeat a set of actions N times, then move on. Each
note in a loop gets a **count** (remaining repetitions). Completing a note in a
counted loop decrements its count instead of finishing it; it only becomes done
at 0. The loop as a whole is done when every note in it reaches 0, and only then
do the notes after the loop become available. Undo restores the count. The loop
edge label shows progress (e.g. "loop · 2 left").

## 11d. AI assistant (future)

An assistant inside the app that edits the graph for you, through the same
actions the keys use (so everything it does is undoable with `u` and shows in
the toast):

- **Add notes by asking:** "add notes for packing for the trip, after Book
  flights", and it creates the notes, links their dependencies, and tags them.
- **Fill in contents:** draft a note's body (steps, checklists, links to look
  up) from its title and the notes around it; on the cursor's note or a
  selection of marked notes.
- **Plan a goal as a tree:** describe something you want to do and it builds a
  whole tree (goal, sub-goals, first actions) with dependencies in the right
  order, shown as a preview you can accept, edit, or throw away before it's
  added.
- **Other help:** split a big note into smaller steps, suggest missing
  dependencies or tags, summarise a tree, answer questions about your notes
  ("what can I do today for #nyc?").
- Opened from a key (and the palette); it sees the cursor's note and tree as
  context. Needs an API key setting, and a clear preview of changes before any
  big edit.

## 11e. Send to phone (future)

Send a note or list to your phone as a text message, e.g. a grocery list before
going to the store:

- A "Send to phone" button on the editor (and a key), sending the note's title
  and its checklist / body, or every note in a tree or marked set as a list.
- Delivered by SMS through a service like Twilio, or Google Voice; the phone
  number and service credentials live in Settings.
- Text only, formatted for a phone (one item per line, done items left out).
  Later, maybe: tick items off by replying.

## 11e2. Available badge

Cards you can do now (everything they depend on is done, the blue-bordered
ones) show a small "available" badge next to the title. Settings: on/off
(`a`, on by default) and its colour (green by default); localStorage
`treeme.availableBadge`.

## 11f. Selection and saved views (future)

- **Selection:** highlight several cards at once (a key toggles the cursor's
  card, like marks but temporary; `Ctrl+A` selects every card on screen;
  selecting a range with `V`-style visual mode later). Selected cards get a
  clear outline; keys that act on one note (complete, tag, hide with Space,
  delete) act on the whole selection.
- **Save a view:** save what's on screen (the selection, or everything shown)
  as a named view. A view stores the query, direction, focus / isolate,
  `zs`, dragged offsets, layout version, cursor, which notes are selected,
  and the Space-hidden state: both what's hidden and the `(` / `)` history,
  so after loading it you can still step through what you hid back then.
- **Views tab:** a tab (next to Tree / Search / Tags) listing saved views,
  with j/k to pick, Enter to load, rename, duplicate, update from the current
  screen, delete. Names are free text.
- **Search:** saved views show up in search and the quick palette by name
  (e.g. `view: groceries` or just typing the name), so loading one is a
  couple of keys away.
- Saved views and context stacks (§9) overlap; they may end up as one thing
  (a context = a saved view + its stack).

## 11g. Links and launchers (future)

- **Links in notes and context stacks:** a note (or a context stack) can hold
  a list of links: web URLs, and local files / folders (`file://` paths, or
  through Tauri's shell open on desktop).
- **Open all:** one button (and a key) opens every link in the note or stack
  as browser tabs, e.g. everything needed to pick up a project. Each link
  also gets its own button to open it alone.
- Links show as a small list on the card / editor with their titles (fetched
  or typed), and count in search (`has:link`).
- The browser may block several pop-ups at once from a web page; the desktop
  app (Phase 8) can open them without that limit, and is the only way to
  open local files.

## 11h. Clearing the view (next)

Two keys to get back to the plain tree fast. `c` for "change", like vim;
both are free in the Tree and Graph tabs (`c` alone is only the Tags tab's
rename, `cm` stays clear marks).

- **`cf` clear filters:** back to the normal tree view in one press. Clears
  the filter text, focus (`f` / `gf`), isolate (`I`), marked-only (`M`),
  notes hidden with Space and notes shown by a jump (`revealed`). Leaves
  alone: show completed, flow / goal direction, the marks themselves, zoom.
  The cursor stays on its note and the view centres on it. One undoable
  view step would be nice but isn't needed; a toast says what was cleared
  ("Cleared the filter, focus and 2 hidden notes"), or "Nothing to clear".
- **`c/` clear and filter:** does everything `cf` does, then puts you in the
  filter box like `/`, empty, so you can start a new search straight away
  instead of deleting the old one. In the Search tab it empties the search
  box and focuses it.
- Both listed in `?` help and rebindable in Settings (group View).

## 12. Phases

| # | Deliverable |
|---|---|
| 0 ✅ | Scaffold, core model, graph index, SCC, inheritance, status/exceptions, cycles, tag hierarchy, query engine, seed data, tests, inspector page (query box + note list + complete/exception) |
| 1 ✅ | Tree view: layout, edges, markdown cards, create/edit, add/remove deps with loop warning, quick-search palette with `#` tag autocomplete. Pulled forward: header filter bar, flow/goal toggle, drag handle-to-handle to link notes |
| 2 ✅ | Vim navigation by column (`h/l` one column, `j/k` whole column across trees, `J/K` siblings, `gg/G/{/}/zz`, counts, trail + child memory), note keys (`Enter/i/x/o/O/n/a/A`), `?` help from the keymap table, draggable cards (offsets per direction, `=` / button resets), undo/redo of every note change (`u`, `Ctrl+R`, header buttons, toast after completing) |
| 3 ✅ | Tabs Tree / Search / Tags (`gt`/`gT`). Search: the same tree view with its own query, empty until you type; all tree keys work, `Enter` in the box puts the cursor on the results, `/` returns to the box, `t` opens the note in the full Tree tab. Tag browser: hierarchy with open/all counts, the tag's notes, rename (`c`), nest/un-nest (`m`, multiple parents), new (`n`), delete (`dd`, children move up), all undoable. Editor only grabs the keyboard on `Enter`/`i`/new note, never when the cursor moves |
| 3b ✅ | Marks + marked-only view, fit view (`F`), searchable/scrollable help and syntax guide, Ctrl+J/K in lists, tag search |
| 3c ✅ | `zf` fits the cursor's tree, `H`/`L` tree's first/last column, Settings overlay to rebind every key |
| 4 ✅ | Focus as root (`f`, and `gf` for the cursor's tree only); goal direction and reverse (`r`) were already in from Phase 1 |
| 5 ✅ | Wikilinks/backlinks: `[[title]]` links rendered and clickable, `[[` autocomplete, Links panel (links to / linked from / missing), renames follow, `gd` picker, card link count; Graph tab (`g4`) with dependency / link lines (`e`), h/j/k/l to the nearest dot |
| 5b (next) | `cf` clears every filter back to the plain tree, `c/` clears and opens the filter box empty (§11h) |
| 6 | OR-dependency variants (cycling, `viaGroup`) |
| 4b ✅ | Edge routing: long edges go through gaps kept open for them, never through cards (§5b); fallback for dragged ends still to do |
| 6b | Counted loops: repeat counts on notes in a loop, completing decrements (§11c) |
| 7 | Context stacks + side panel |
| 8 | Desktop: Tauri, global-hotkey transparent overlay, file/SQLite storage |
| 9 | AI assistant: add notes by asking, fill in contents, plan a goal as a tree (§11d) |
| 10 | Send to phone: text a note or list (e.g. groceries) by SMS / Google Voice (§11e) |
| 11 | Selection (`Ctrl+A`), saved views with their hidden state, Views tab, views in search (§11f) |
| 12 | Links in notes and context stacks, open all as tabs, local files on desktop (§11g) |

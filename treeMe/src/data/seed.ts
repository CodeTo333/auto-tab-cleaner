import type { Context, DependencyGroup, Note, Tag } from '../core/types'

/**
 * Dummy data covering every feature in PLAN.md:
 *  - tattoo chain (try completing "Save up $1,500" as an exception)
 *  - NYC apartment with OR-dependency groups and a viaGroup after
 *  - Photoshop tree with a #dating branch, plus loose #dating notes
 *
 * There is only one kind of tree; flow vs goal direction is purely a view.
 * Tags go on the most downstream notes (nothing depends on them) and flow
 * back to everything they depend on.
 *  - dogs depending on an animals tree (`#dogs && not #animals`)
 *  - #skills / #projects tag hierarchy, backlinks, a loop, completed notes
 *  - one context with a stack
 */

const BASE = Date.UTC(2026, 9, 1)

const tag = (id: string, parentIds: string[] = []): Tag => ({ id, name: id, parentIds })

export const seedTags: Tag[] = [
  tag('skills'),
  tag('photoshop', ['skills']),
  tag('cooking', ['skills']),
  tag('projects'),
  tag('treeme', ['projects']),
  tag('vimscope', ['projects']),
  tag('pay2win', ['projects']),
  tag('career'),
  tag('money'),
  tag('school'),
  tag('nyc'),
  tag('housing'),
  tag('tattoo'),
  tag('dating'),
  tag('reading'),
  tag('animals'),
  // Deliberately not nested under #animals, so `#dogs && not #animals` works.
  tag('dogs'),
  tag('context'),
]

interface NoteSpec {
  id: string
  title: string
  todo?: string
  body?: string
  tags?: string[]
  /** Shorthand for a single dependency group. */
  deps?: string[]
  groups?: DependencyGroup[]
  done?: boolean | 'exception'
}

let order = 0
const note = (s: NoteSpec): Note => {
  const createdAt = BASE + order++ * 60_000
  const groups = s.groups ?? (s.deps?.length ? [{ id: 'main', deps: s.deps.map((noteId) => ({ noteId })) }] : [])
  return {
    id: s.id,
    title: s.title,
    todo: s.todo ?? '',
    body: s.body ?? '',
    tags: s.tags ?? [],
    status: s.done ? 'done' : 'open',
    ...(s.done ? { completion: s.done === 'exception' ? 'exception' : 'normal', completedAt: createdAt + 3_600_000 } : {}),
    createdAt,
    updatedAt: createdAt,
    dependencyGroups: groups,
  } as Note
}

export const seedNotes: Note[] = [
  // ── Tattoo (reads naturally in flow direction) ────────────────────────
  note({ id: 'get-job', title: 'Get a job', tags: ['career'], todo: 'Apply to **5 places** a week.' }),
  note({
    id: 'save-1500',
    title: 'Save up $1,500',
    tags: ['money'],
    deps: ['get-job'],
    todo: 'Put $200 from every paycheck into savings.',
    body: 'Got gifted cash or won a scratch-off? Complete this as an **exception**.',
  }),
  note({ id: 'tattoo', title: 'Get a tattoo', deps: ['save-1500'], todo: 'Book a consult.' }),
  note({ id: 'tattoo-spongebob', title: 'Get a SpongeBob tattoo', tags: ['tattoo'], deps: ['tattoo'] }),
  note({ id: 'tattoo-hellokitty', title: 'Get a Hello Kitty tattoo', tags: ['tattoo'], deps: ['tattoo'] }),

  // ── NYC apartment (OR dependencies) ───────────────────────────────────
  note({ id: 'job-offer', title: 'Get job offer', tags: ['career'] }),
  note({ id: 'finish-semester', title: 'Finish current semester (if in one)', tags: ['school'] }),
  note({ id: 'graduate-no-offer', title: 'Graduate with no job offers', tags: ['school'] }),
  note({ id: 'research-nyc-jobs', title: 'Research multiple jobs to work in NYC', tags: ['career'] }),
  note({
    id: 'nyc-apartment',
    title: 'Find apartments in NYC',
    tags: ['nyc', 'housing'],
    todo: '- [ ] StreetEasy\n- [ ] Ask friends about roommates',
    groups: [
      {
        id: 'offer',
        label: 'Got a SWE offer',
        deps: [{ noteId: 'job-offer' }, { noteId: 'finish-semester' }],
      },
      {
        id: 'no-offer',
        label: 'No offer yet',
        deps: [{ noteId: 'graduate-no-offer' }, { noteId: 'research-nyc-jobs' }],
      },
    ],
  }),
  note({
    id: 'two-jobs',
    title: 'Pick up two jobs',
    tags: ['money'],
    body: 'Only needed if the apartment came through the *no offer* path.',
    groups: [{ id: 'main', deps: [{ noteId: 'nyc-apartment', viaGroup: 'no-offer' }] }],
  }),

  // ── Photoshop (reads naturally in goal direction) ─────────────────────
  note({
    id: 'photoshop',
    title: 'Photoshop editing',
    tags: ['photoshop'],
    deps: ['ps-layers-masks', 'ps-color', 'ps-dating-photos'],
    body: 'Overall goal: be comfortable editing any photo end to end.',
  }),
  note({ id: 'ps-layers-masks', title: 'Master layers & masks', deps: ['ps-layers-panel', 'ps-layer-masks'] }),
  note({ id: 'ps-layers-panel', title: 'Learn the layers panel', done: true }),
  note({ id: 'ps-layer-masks', title: 'Learn layer masks', todo: 'Follow the masking tutorial; redo it from memory.' }),
  note({ id: 'ps-color', title: 'Color grading', deps: ['ps-curves', 'ps-luts'] }),
  note({ id: 'ps-curves', title: 'Curves adjustment layers' }),
  note({ id: 'ps-luts', title: 'Learn about LUTs' }),
  note({
    id: 'ps-dating-photos',
    title: 'Edit dating profile photos',
    tags: ['dating'],
    deps: ['ps-skin', 'ps-lighting', 'ps-pick-photos'],
    body: 'See [[Article: photo tips from a photographer]].',
  }),
  note({ id: 'ps-skin', title: 'Skin retouching basics', deps: ['ps-layer-masks'] }),
  note({ id: 'ps-lighting', title: 'Natural lighting fixes', deps: ['ps-curves'] }),
  note({ id: 'ps-pick-photos', title: 'Pick the best 6 photos', todo: '- [x] Shortlist 15\n- [ ] Ask a friend to rank' }),

  // ── Loose #dating notes ───────────────────────────────────────────────
  note({
    id: 'article-photo-tips',
    title: 'Article: photo tips from a photographer',
    tags: ['dating', 'reading'],
    body: 'Natural light, no sunglasses, one full-body shot. Applies to [[Edit dating profile photos]].',
  }),
  note({ id: 'article-first-message', title: 'Article: what makes a good first message', tags: ['dating', 'reading'] }),
  note({ id: 'read-attached', title: "Read 'Attached'" }),
  note({ id: 'attachment-notes', title: 'Take notes on attachment styles', tags: ['dating', 'reading'], deps: ['read-attached'] }),

  // ── Animals → dogs (dog root depends on another tree) ─────────────────
  note({ id: 'animal-biology', title: 'Learn basic animal biology', tags: ['animals'], done: true }),
  note({ id: 'animal-behavior', title: 'Understand animal behavior', tags: ['animals'], deps: ['animal-biology'] }),
  note({ id: 'dog-breeds', title: 'Research dog breeds', deps: ['animal-behavior'] }),
  note({ id: 'dog-pick-breed', title: 'Pick a breed', deps: ['dog-breeds'] }),
  note({ id: 'dog-find', title: 'Find a breeder or shelter', deps: ['dog-pick-breed'] }),
  note({ id: 'dog-adopt', title: 'Adopt a dog', tags: ['dogs'], deps: ['dog-find'], todo: '- [ ] Crate\n- [ ] Food\n- [ ] Vet appointment' }),

  // ── Cooking skill (includes an exception) ─────────────────────────────
  note({ id: 'cooking', title: 'Cooking', tags: ['cooking'], deps: ['cook-knife', 'cook-omelette', 'cook-stock'] }),
  note({ id: 'cook-knife', title: 'Knife skills' }),
  note({ id: 'cook-omelette', title: 'Make a good omelette', deps: ['cook-knife'] }),
  note({
    id: 'cook-stock',
    title: 'Make stock from scratch',
    deps: ['cook-knife'],
    done: 'exception',
    body: 'Did this at a friend’s place before learning knife skills.',
  }),

  // ── Projects (a chain inside a goal: tests the deepest-layer rule) ────
  note({ id: 'treeme-v1', title: 'treeMe v1', tags: ['treeme'], deps: ['treeme-p0', 'treeme-p1', 'treeme-p2'] }),
  note({ id: 'treeme-p0', title: 'Phase 0: core model', done: true }),
  note({ id: 'treeme-p1', title: 'Phase 1: tree view', deps: ['treeme-p0'] }),
  note({ id: 'treeme-p2', title: 'Phase 2: vim navigation', deps: ['treeme-p1'] }),
  note({ id: 'vimscope-publish', title: 'vimscope: publish to Chrome Web Store', tags: ['vimscope'], deps: ['vimscope-listing', 'vimscope-vimium'] }),
  note({ id: 'vimscope-listing', title: 'Write store listing + screenshots' }),
  note({ id: 'vimscope-vimium', title: 'Fix Vimium key conflict', done: true }),
  note({ id: 'pay2win-deploy', title: 'pay2win: deploy', tags: ['pay2win'] }),

  // ── A loop (allowed, with a warning) ──────────────────────────────────
  note({ id: 'need-experience', title: 'Get experience', tags: ['career'], deps: ['need-internship'], body: 'Classic: need experience to get the internship…' }),
  note({ id: 'need-internship', title: 'Get an internship', tags: ['career'], deps: ['need-experience'], body: '…and need the internship to get experience.' }),

  // ── Floating notes ────────────────────────────────────────────────────
  note({ id: 'groceries', title: 'Buy groceries', todo: '- [ ] eggs\n- [ ] rice\n- [ ] spinach' }),
  note({ id: 'call-mom', title: 'Call mom' }),

  // ── Context stack notes for "Photoshop practice" ──────────────────────
  note({
    id: 'ctx-ps-1',
    title: 'Where I left off',
    tags: ['photoshop', 'context'],
    body: 'Halfway through the masking tutorial (step 7, refine edge). PSD is in `~/art/mask-practice.psd`.',
  }),
  note({
    id: 'ctx-ps-2',
    title: 'Today’s checklist',
    tags: ['photoshop', 'context'],
    todo: '- [x] Re-watch masking intro\n- [ ] Finish step 7–9\n- [ ] Redo from memory',
  }),
  note({ id: 'ctx-ps-3', title: 'Open questions', tags: ['photoshop', 'context'], body: '- Why does refine edge leave halos on hair?' }),
]

export const seedContexts: Context[] = [
  {
    id: 'ctx-photoshop',
    name: 'Photoshop practice',
    query: '#photoshop',
    viewType: 'tree',
    direction: 'goal',
    cursor: 'ps-layer-masks',
    stack: ['ctx-ps-1', 'ctx-ps-2', 'ctx-ps-3'],
    lastVisited: BASE + 86_400_000,
  },
]

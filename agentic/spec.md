TOKENS_USED: ~1845

## Intent

Bridgecode is a local Windows desktop application for engineering projects. Opening a repository starts or resumes its Bridgecode environment; the user gives an outcome to one accountable Claude root and follows that task in one conversation.
The root routes, directs, integrates, verifies and reports through the Bridgecode method; delegates (Codex builders, fresh Claude reviewers and planners) run through the local server's native delegation.
The user decides goals, rubric changes, re-defines, acceptance and outward actions; the method decides states, outcomes and required judgments.
The full product definition is `Bridgecode-0.1-Windows-Specification.md`; this file holds the parts the code has reached and the decided constraints.

## Inputs

- A local folder the user opens, from the desktop app: a Git repository, or a folder in none, where the install first creates a local repository with the folder's files as its first commit; mapped drives, spaces, Unicode paths and linked checkouts occur.
- The user's messages to the root and their answers to pending decisions, from the desktop composer.
- Provider accounts the user signs into on the local server: Claude and Codex instances, each with its own catalog, models and efforts.
- The bundled Bridgecode method payload: engine, flow, cards, specialists, role profiles (cheapGPT cheap and cheap-100).
- Provider events from each delegate's native session: start, output, tool use, completion, error with any pending retry, and model and effort where the provider reports them.

## Behaviour

- Terms: task = an authorized engineering outcome; call = one assignment to a delegate, with packet, role and assigned checkout; turn = one exchange with a provider; candidate = the exact revision submitted to a gate; receipt = the durable record that a run, identity or human decision happened; route, rubric, BEST, outcome, ladder, PREVENT, gate, edition, extension and profile keep their Bridgecode method meanings.
- A delegated child starts on a requested provider instance and model with its task and no parent history, optionally in its own worktree.
- A child never exceeds its parent's permission mode; Stop on a parent stops its delegated children; a child's settled result wakes its parent once.
- Native subagents spawned inside a provider stay read-only children whose approvals bubble to the parent.
- Provider capabilities, not provider names, decide what orchestration and clients offer.
- Opening a project in the installed app installs the method bundled with that app; no environment variable or source checkout is involved.
- An update stops only on a managed file the user changed since its install; the stop names the folder and offers to leave it as it is (no startup install, update or notice for it, while Settings > Engine still acts on it) or Repair, which keeps each changed file beside the restored one as `<file>.backup` (numbered when taken).
- The server writes each child's provider activity, errors and exact final reply to its call's run directory, so the root sees an open call's progress and the engine reads its result.

## Outputs

- For the user: one task conversation with the root's route, progress, results, delegate activity grouped and inspectable, and pending decisions with their consequence and recommendation.
- For the method: each call's exact final output, provider identity, observed model and effort, setup result, provider events, checkout and revision, delivered once.
- For the project: Bridgecode memory under `agentic/`, task records and retained receipts in app-owned local storage.
- A Windows x64 installer and its SHA-256.

## Constraints

- Windows x64 is the 0.1 platform; success is judged in the installed Windows application, and a local browser is a development surface only.
- No product path constructs, launches or falls back to a shell `codex exec` delegate; every delegate call goes through the server's native delegation and provider adapters.
- A human decision advances a task only with a single-use receipt the server signs from an authenticated desktop event bound to that task, its question or re-plan and its candidate; a tool approval, another task's answer, a prompt record or an agent's paraphrase never stands in for it.
- Each call reaches its provider with the profile's instance, model and effort; a model or effort the provider's own record shows substituted or missing holds the affected judgment, never filled from the request; a reviewer reused from the build holds the judgment.
- The MIT notice and third-party notices ship with every build; no T3 name, logo or trademark appears in the product (TRADEMARK.md).
- Dependency licenses are checked against `third-party-licenses.config.json` before any package is built.
- Telemetry, analytics, update feeds and crash reporting go to no T3-owned destination; fork builds disable them until a fork-owned destination is configured.
- App identifiers, data paths and settings are fork-owned and isolated from any T3 installation on the same machine.
- No push, pull request, publication or release happens without the user's authorization for that act.
- The product name is Bridgecode; the 0.1 Windows installer ships unsigned as an internal artifact.

## Directions

- Surface for 0.1: the Windows desktop app only, with a Claude root and native Claude and Codex delegates; web served inside the desktop shell, no mobile, marketing site, hosted service, T3 Connect, scheduled tasks, free-standing agent threads, outside-agent launch, general workflow authoring or unrelated provider pickers.
- Expansion after 0.1: every narrowed surface above is a deferral, not a removal of intent; 0.2 adds the Codex-only, Claude-only and EXP editions with the cheapGPT and cLoop profiles, then Gemini/Antigravity, Meta models and OpenCode, and any change must keep each surface decision recordable per edition and provider.
- Non-engineering work may later get its own engine inside Bridgecode or a separate app; undecided, and nothing in 0.1 depends on it.
- Stance: kindred refinement of the two upstreams; a new component earns its place only when the build would otherwise lose a required behaviour.
- Design direction (owner-chosen): "Honest preview". Governing principles:
  - **Bret Victor:** show the effect of an action as it happens (Inventing on Principle). The install countdown lists the exact paths zero will write, and Cancel visibly removes them.
  - **Susan Kare:** meaning at 16 px with the fewest pixels (the original Macintosh icons). The Π-span mark is a pixel mark on a 16-pixel grid: a two-row deck with a one-row arch, and two three-pixel pillars. The owner's reference is `temporary/bridgecode-logo.png`. The boot splash shows the mark alone on the background, no plate, as a watermark: one flat colour with hard pixel edges, the mark's white (#fbfbf9) in dark and its ink (#111111) in light, at 40% opacity.
  - **Surfaces:** near-white #fbfbf9 and ink #111; IBM Plex Sans for text and IBM Plex Mono for paths; 1.5 px ink borders and 4 px radii; the one act that writes is filled ink.

  Vetoed: the zinc / blue-violet / rounded-card package, the app's current look. It applies first to the bridgecoded flow, the Engine section and the mark. The rest of the T3 UI moves toward it gradually, or to a middle point between the two (Backlog).

## Open decisions

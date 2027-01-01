TOKENS_USED: ~1845

## Intent

Bridgecode is a local Windows desktop application for engineering projects. The owner opens a project and works with Claude or Codex in a conversation.
The agent follows the project's policy and runs `engine.mjs start|where|save|review|finish`. Goals live in `agentic/goals.md`. Review runs in a fresh sub-agent of the same provider.
The owner decides goals, acceptance and outward actions.
The full product definition is `Bridgecode-0.1-Windows-Specification.md`; this file holds the parts the code has reached and the decided constraints.

## Inputs

- A local folder the user opens, from the desktop app: a Git repository, or a folder in none, where the install first creates a local repository with the folder's files as its first commit; mapped drives, spaces, Unicode paths and linked checkouts occur.
- The user's messages to the root and their answers to pending decisions, from the desktop composer.
- Provider accounts the user signs into on the local server: Claude and Codex instances, each with its own catalog, models and efforts.
- The published Bridgecode 4.6.12 package, bundled unmodified.
- Provider events from each delegate's native session: start, output, tool use, completion, error with any pending retry, and model and effort where the provider reports them.

## Behaviour

- A delegated child starts on a requested provider instance and model with its task and no parent history, optionally in its own worktree.
- A child never exceeds its parent's permission mode; Stop on a parent stops its delegated children; a child's settled result wakes its parent once.
- Provider capabilities, not provider names, decide what orchestration and clients offer.
- Opening a project in the installed app installs the method bundled with that app; no environment variable or source checkout is involved.
- The app runs the package's update command. If the package cannot recognize an install, the app can reinstall with the same edition, hooks and explore choice, restoring the prior install on failure. An edited file waits for Repair, which saves it as `<file>.backup` (numbered when taken). The owner can leave the folder as it is and still act from Settings > Engine.
- The package hook keeps each owner message whole and reminds the agent, including the first message and messages sent while the agent works. The app runs the hook when the project does not already run it.

## Outputs

- For the user: one project conversation with progress, results, agent activity and pending decisions.
- For the project: goals and memory under `agentic/`, with the owner's words and saved versions kept in Git.
- A Windows x64 installer and its SHA-256.

## Constraints

- Windows x64 is the 0.1 platform; success is judged in the installed Windows application, and a local browser is a development surface only.
- The app uses provider sessions for Claude and Codex.
- The MIT notice and third-party notices ship with every build; no T3 name, logo or trademark appears in the product (TRADEMARK.md).
- Dependency licenses are checked against `third-party-licenses.config.json` before any package is built.
- Telemetry, analytics, update feeds and crash reporting go to no T3-owned destination; fork builds disable them until a fork-owned destination is configured.
- App identifiers, data paths and settings are fork-owned and isolated from any T3 installation on the same machine.
- No push, pull request, publication or release happens without the user's authorization for that act.
- The product name is Bridgecode; the 0.1 Windows installer ships unsigned as an internal artifact.

## Directions

- Surface for 0.1: the Windows desktop app only, with Claude and Codex; web served inside the desktop shell, no mobile, marketing site, hosted service, T3 Connect, scheduled tasks, free-standing agent threads, outside-agent launch, general workflow authoring or unrelated provider pickers.
- Expansion after 0.1: the other surfaces above are deferred, along with Gemini/Antigravity, Meta models and OpenCode.
- Non-engineering work may later get its own engine inside Bridgecode or a separate app; undecided, and nothing in 0.1 depends on it.
- Stance: kindred refinement of the two upstreams; a new component earns its place only when the build would otherwise lose a required behaviour.
- Design direction (owner-chosen): "Honest preview". Governing principles:
  - **Bret Victor:** show the effect of an action as it happens (Inventing on Principle). The install countdown lists the exact paths zero will write, and Cancel visibly removes them.
  - **Susan Kare:** meaning at 16 px with the fewest pixels (the original Macintosh icons). The Π-span mark is a pixel mark on a 16-pixel grid: a two-row deck with a one-row arch, and two three-pixel pillars. The owner's reference is `temporary/bridgecode-logo.png`. The boot splash shows the mark alone on the background, no plate, as a watermark: one flat colour with hard pixel edges, the mark's white (#fbfbf9) in dark and its ink (#111111) in light, at 40% opacity.
  - **Surfaces:** near-white #fbfbf9 and ink #111; IBM Plex Sans for text and IBM Plex Mono for paths; 1.5 px ink borders and 4 px radii; the one act that writes is filled ink.

  Vetoed: the zinc / blue-violet / rounded-card package, the app's current look. It applies first to the bridgecoded flow, the Engine section and the mark. The rest of the T3 UI moves toward it gradually, or to a middle point between the two (Backlog).

## Open decisions

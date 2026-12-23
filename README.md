# Bridgecode

Bridgecode is a harness customization for engineering tasks. It installs an opinionated workflow into the coding agents you already use, Claude Code and Codex, and gives you a desktop agent development environment (ADE) built around it.

## Download

**[Download Bridgecode 0.1.13 for Windows x64](https://github.com/LycurgusxLycurgus/bridgecode-app/releases/download/v0.1.13-engine.12/Bridgecode-0.1.13-engine.12-x64.exe)** · [Latest release](https://github.com/LycurgusxLycurgus/bridgecode-app/releases/latest)

The installer is unsigned. If SmartScreen appears and you trust the download, choose **More info → Run anyway**.

**macOS** — Build a disk image for Apple silicon or Intel using the [Mac build and test guide](docs/release/MAC-LINUX-BUILD.md). Open the matching DMG, drag Bridgecode into Applications, then launch it from there. Local builds are ad hoc signed. This checkout includes the 4.6.7-app.12 engine.

Linux builds remain unverified. Contributions are welcome. See the [contributing guide](CONTRIBUTING.md).

## The harness customization

Say you ask an agent to fix a CSV export that drops rows. A passing test tells you what the test covered. You also want to see the product export the file that failed and account for every row. Bridgecode makes that demonstration part of the task.

### Route every task

| Route            | When it fits                                                                              |
| ---------------- | ----------------------------------------------------------------------------------------- |
| ASSESS           | You want an answer or review without changing anything.                                   |
| DIRECT           | One known change fits in a single attempt and a way to verify it already exists.          |
| KNOWN_SOLUTION   | The project or your instructions show how to do the work, and it needs the full workflow. |
| UNKNOWN_SOLUTION | The approach needs investigation or the result depends on model output.                   |

The last two routes follow **DEFINE → LOOP → GATE → ACCEPT → DONE**.

### DEFINE the finish line

You set the goals. The agent turns them into a rubric of observable criteria. CORE covers what makes the outcome useful. NON-CORE covers the remaining details. Every required criterion counts at the gate. Once all required CORE criteria pass, the rubric freezes. Changing it takes a re-plan with you.

Each goal gets a run recipe with real input, the command or walkthrough, and the output to inspect. For the export, that might mean comparing the IDs in the downloaded CSV with the IDs in the source data.

### LOOP in shots

A **shot** is one attempt at everything still open, CORE first.

1. **Step back.** Before each shot and after a failure, the agent revisits the whole problem. What caused it? What result would distinguish a real fix from one that only looks right?
2. **Build and check.** Run type checks, lint, locked checks for rules that must always hold, and affected tests first.
3. **Run the product.** The engine runs the recipes for open goals and goals touched by the change. Assertions check exact results. Where judgment matters, the agent cites the specified evidence.
4. **Keep progress.** BEST is the last protected revision. The engine can commit partial progress as long as no established criterion fails. A regression needs repair or a revert to BEST. Reverting preserves the task record.

Expensive work follows signals or waits for the gate. For example, if the same criterion fails twice, the engine suggests a fresh attempt by another agent. A third failure makes that intervention mandatory.

### GATE, ACCEPT and DONE

Once every required criterion passes, the gate normally runs the product end to end and checks the full suite once. Later gates can rerun only failed or changed checks. A fresh, read-only reviewer examines outstanding review items without knowing who wrote the work. A failure sends the task back to the loop.

You see the results and decide whether to accept and merge. The engine checks the quoted answer against your recorded words. A qualified answer prompts a revised question. On yes, the engine fast-forwards the starting branch to BEST when possible.

### What the engine enforces

A single file, `.bridgecode/engine/engine.mjs`, enforces what code can compute. It tracks transitions, records runs and revisions, checks delegate identities and protects established results. You own the goals and final decision.

Builder, reviewer and planner roles can use different models. The Fusion edition supports a Claude lead with Codex delegates. The cheapGPT extension puts cheaper models on the routine roles, and cLoop judges the work with a two-seat council.

## The app

- Open a repository to install the bundled method. Check its status in **Settings → Engine**.
- Run local Claude Code and Codex sessions with your existing subscriptions. Install and sign in to the agents you use first.
- Follow a task in one thread. Inspect delegate activity and answer decisions as they come up.
- Use separate worktrees for independent changes and review the diff before accepting.

## Build from source

Install [Vite+](https://viteplus.dev/guide/). From the project root, run `vp i`, then choose a development command.

- `vp run dev:desktop` launches Electron.
- `vp run dev` starts the server and web app together.
- `vp run dev:server` and `vp run dev:web` start them separately.

See the [development runbook](docs/operations/00_development.md#first-checkout) for native dependencies and the [build handoff](docs/release/MAC-LINUX-BUILD.md) for packaging.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## License

MIT — see [LICENSE](LICENSE).

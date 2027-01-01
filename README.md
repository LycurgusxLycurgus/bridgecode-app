# Bridgecode

Bridgecode is a harness customization for engineering tasks. It installs an opinionated workflow into the coding agents you already use, Claude Code and Codex, and gives you a desktop agent development environment (ADE) built around it.

## Download

**[Download Bridgecode 0.1.18 for Windows x64](https://github.com/LycurgusxLycurgus/bridgecode-app/releases/download/v0.1.18-engine.13/Bridgecode-0.1.18-engine.13-x64.exe)** · [Latest release](https://github.com/LycurgusxLycurgus/bridgecode-app/releases/latest)

The installer is unsigned. If SmartScreen appears and you trust the download, choose **More info → Run anyway**.

Updates keep your threads and settings. If you need the earlier version again, see [Go back to an earlier version](docs/user/going-back.md).

macOS and Linux are coming soon. Contributions are welcome. See the [build handoff](docs/release/MAC-LINUX-BUILD.md) and [contributing guide](CONTRIBUTING.md).

## The harness customization

You ask an agent to fix a CSV export that drops rows.
A passing test tells you what the test covered. You still need to know whether
the export that failed now includes every row.

Before touching anything, the agent says what it understood and what it plans
to do, so you can correct it. It uses the result as you would. For the CSV fix,
that means exporting the data that triggered the bug and checking every row.

When work spans conversations, the agent keeps what you asked for in a goal.
You can start a new conversation and say “continue.” Each goal goes through
four phases: understand, make it work, make it lean, and deliver. At the end of
each phase, a fresh reviewer who has never seen the conversation looks for
what falls short. The agent fixes what fails and asks for another review.

### What stays in the project

- `agentic/goals.md` is private. It holds the open goal, your lasting requirements, and what can wait.
- `agentic/memory.md` points future agents to what they need to know about the product and how it is built.

### Editions in the app

- **Fusion** and **Claude only** both use Claude Code to lead the work.
- **Codex only** uses Codex to lead the work.
- **Custom** lets another agent, such as OpenCode, lead. The first conversation adapts Bridgecode to that agent.

### What the code enforces

The code records your messages and the review results. It requires the reviews
to pass in order before it will close a goal. The agent still has to use the
result and report what it saw. The host starts the fresh reviewer. If it
cannot start one, the goal stays open.

## The app

- Open a repository to install the bundled method. Check its status in **Settings → Engine**.
- Run local Claude Code and Codex sessions with your existing subscriptions. Install and sign in to the agents you use first.
- Follow a task in one thread. Inspect what the reviewer does and answer decisions as they come up.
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

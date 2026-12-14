# Contributing to Bridgecode

Contributions are welcome. Bridgecode is young, so open an issue before a large change and say what problem it solves.

## Good first contributions

- **macOS and Linux builds.** Follow [docs/release/MAC-LINUX-BUILD.md](docs/release/MAC-LINUX-BUILD.md).
- **Bug reports** from real use: what you ran, what you expected, what happened, and the logs.
- **The cheapGPT and cLoop extensions**, which are still in progress.

## How to work

- Keep pull requests small and focused on one problem.
- Explain the change and show how you verified it: the command you ran and what it printed.
- Changes to the method itself (`apps/desktop/resources/bridgecode/`) should keep the package's own tests passing.
- Never commit secrets, API keys or a project's local Bridgecode install files.

## Development

See "Build from source" in the [README](README.md).

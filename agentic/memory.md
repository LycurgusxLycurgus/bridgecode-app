# Memory

What future work must know. Each line says what a document holds; open the one you are about to touch.

## The product

- [rubric.md](rubric.md): what the app must keep doing, each line with the check that guards it. Long: search it by part. Locked checks point to it, so its identifiers don't change.
- [spec.md](spec.md): what the app is, its inputs, behaviour and limits.
- [design/DESIGN.md](design/DESIGN.md): how it looks and why.

## How it is built and worked on

- [architecture.md](architecture.md): the parts, how to run and check them, decisions with their reasons, and what was tried and rejected.
- [architecture-extension.md](architecture-extension.md): rules from the earlier engine that were still on trial. The current instructions replace its step back.
- [default-styles.md](default-styles.md): what the model does by habit in each craft.
- [Bringing in a new base](../docs/internals/18_t3-updates.md): the whole process, with one record for each update beside it.
- [Going back](../docs/user/going-back.md): how a user returns to an earlier version with their data.

## On this computer only

- `temporary/FUTURE-TASKS.md`: the roadmap. `agentic/done/` and `agentic/tasks/`: finished work and the owner's earlier messages.
- Packaged test copies need their own `APPDATA` and `T3CODE_HOME`, because the owner may have the app open.
- The development copy takes `apps/server` as its project and installs Bridgecode inside it. Start it with `T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD=false`, its own `T3CODE_HOME`, and no keys in its environment: an agent tried there can print them.

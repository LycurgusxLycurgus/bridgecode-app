/**
 * The project's note on its own harness. Its first line says where Custom stands; the file is never
 * deleted, because it is the only list of what was connected.
 */
export const HARNESS_NOTE = "agentic/harness.md";
const UNFINISHED = "Status: not finished yet";
const WORKING = "Status: working";
const UNUSED = "Status: not in use";
const STATUS = /^Status:[^\n]*(?:\r?\n)*/u;

/** Null: this project does not use Custom. */
export function harnessState(note: string | null): "unfinished" | "finished" | null {
  if (note === null || note.startsWith(UNUSED)) return null;
  return note.split("\n", 1)[0]!.trim() === WORKING ? "finished" : "unfinished";
}
export const startHarnessNote = (note: string | null) =>
  `${UNFINISHED}\n\n${note?.replace(STATUS, "") ?? "# Harness\n\nThe agent that adapts Bridgecode writes here which harness it is, how each part was connected, how to check it, and what it cannot do.\n"}`;
export const retireHarnessNote = (note: string) =>
  `${UNUSED}. The files listed here may still be in the project.\n\n${note.replace(STATUS, "")}`;

const ADAPT_START =
  "Make Bridgecode work in the agent harness you are running in now, so that you can lead the work in this project with it.";
export const isAdaptMessage = (text: string): boolean =>
  text === adaptMessage("AGENTS.md") || text === adaptMessage("CLAUDE.md");

/** The first message of Custom: it runs in the harness to adapt, whose ways only that agent can find out. */
export const adaptMessage = (instructions: string) => `${ADAPT_START}

Bridgecode is already installed here. Its instructions are in ${instructions} and its engine is .bridgecode/engine/engine.mjs. It was made for Claude Code and Codex, so parts of it may not reach you by themselves.

1. Find out which harness this is and its version, and how it really does these four things: load a project's instructions, run something on each message I send, run something when a conversation starts or is compacted, and start a fresh agent with its own context. Use its own help, its documentation and its own program files. Look at nothing else outside this project: other projects and files on this computer are private. Never list environment variables or open files that hold keys or sign-ins: what you read is sent to your model's provider. Write what you settle and connect in ${HARNESS_NOTE} as you go, because a long conversation can be shortened without warning. Don't assume it works like Claude Code or Codex. If it is one of those two, tell me that Fusion, Claude only or Codex only already covers it, and only check that it works.

2. Read ${instructions} and the engine's help and source, and decide what each part needs here. Connect only what does not work already, with this harness's own files, inside this project:
   - The instructions must be read at the start of every conversation. If this harness does not read ${instructions}, add the smallest file it does read that leads there. Don't keep a second copy of the instructions.
   - Each message I send should be kept and answered with Bridgecode's short reminder, and a conversation that starts or is compacted should get back what was open. If the engine has commands for this, such as \`turn\` and \`begin\`, call them from this harness's hooks or plugins. If it has none, leave this part out and say so.
   - What you connect does nothing, without an error, when .bridgecode/engine/engine.mjs is not there, so removing Bridgecode never breaks this harness.
   - Where Bridgecode asks for a fresh reviewer or another agent, use this harness's own way to start one. If it has none, write down how that step will be done instead. If it names a model this harness cannot run, use your own.

3. Limits. Don't edit Bridgecode's own files, which .bridgecode/installation.json lists: an update would undo it. Keep my existing instructions and settings. Change nothing outside this project, install nothing and sign in to nothing without asking me first.

4. Try it for real: start a new conversation of this harness in this project, if it can be done from the terminal (close its input and set a time limit, so it cannot wait forever), and see that it knows Bridgecode without being told and that each connected part runs. Repair what fails. What you could not see working, say so.

5. Complete ${HARNESS_NOTE}, keeping what it says of other harnesses: this harness and its version, each part with the file that connects it, how to check it, and what it cannot do. A later agent will use it to repair, update or remove this. Its first line stays "${UNFINISHED}" until you have seen the instructions reach a new conversation and a fresh agent start and answer, or have written here how that step is done without one; then replace that line with "${WORKING}". The app reads it.

Then tell me in a few plain words what works now, what does not, and what I have to do, such as opening a new conversation.`;

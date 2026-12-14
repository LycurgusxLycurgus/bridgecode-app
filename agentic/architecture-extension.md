# Architecture extension

Staging for `architecture.md`: rules tried in this repository before they are integrated. A rule moves into `architecture.md` (its `## Vetoes` or `## Decisions`) once a task has shown it works; a rule that does not work is removed here.

## Core rules

The project's core rules, read at every step back. Kept short so they can be read each time. When a decision needs more, read `architecture.md` `## Decisions` and `## Vetoes`, the spec's Behaviour and Constraints, and the rubric criteria in scope.

- AX-01, the step back: a step back sees the whole before the detail and rejects the LLM default practices (adding where it should delete, fixing details where it should look at the whole, satisfying the measure instead of the goal). It is written in the reply as an analysis of the problem, so that the user can follow the work and the rules stay in the root's own context, in this fixed form. Each line holds one conclusion, and a line that concludes nothing says "none". Every specialist is accounted for in every step back, the twelve together (four core, eight full), so the user can audit whether the specialist triggers fire as they should:
  ```
  STEP BACK · <route> · <state> · CORE x/y · NON-CORE x/y
  - Problem (the whole): <what is failing or being decided, against the goal>
  - Cause/class: <the class of failure and its origin, never the last fix>
  - Default practices (bertram-gilfoyle, LLM default practices):
    - Remove first: <what is deleted or not added>
    - The whole, not the detail: <the class fixed, not the instance>
    - The goal, not the measure: <what is checked directly>
  - Real property: <the evidence that shows it, and the counterfeit it excludes>
  - Core specialists (all four, every time):
    - best-agent: <conclusion>
    - bertram-gilfoyle: <conclusion>
    - tony-stark: <conclusion>
    - signal: <conclusion>
  - Full specialists (all eight, every time):
    - <each one used, one line each: name (loaded | named by the engine for this state, and why) → conclusion>
    - Not used: <every other one of taste, design, writing, copywriting, imagegen, monoprompting, distillation, memory, each with a brief reason>
  - Local: <core rules and architecture vetoes applied → conclusion>
  - Objection: <what the user or a judge would raise, and the answer>
  - Next: <the one-block>
  ```
- AX-02: DON'T decide or change anything agentic or that prompts or instructs an LLM (packets, assignments, policy text, cards, engine rules for delegates, agent flows, or criteria tagged `prompt` or `llm`) without checking it against the method's prompts (monoprompting, signal, bertram-gilfoyle, tony-stark) and the two agentic prompts in `agentic-prompts/` (`monoagentic-1.4.txt`, `pro-agentic-1.3.txt`; kept out of git) | unchecked assignments primed a loop-breaker with a hypothesis and over-specified rubric wording; the user caught both | instead, before the change, state what each of those prompts concludes for it, and give delegates evidence and the criterion, never a case to look for.
- AX-03: DON'T open a build loop for a criterion that is already established | the engine refuses both the loop's judging and every exit from it (native-dispatch-spine, 2026-12-01) | instead take an ambiguity on an established criterion to the gate, which judges every criterion end to end.

#!/usr/bin/env bash
# Law RT2 (app-464, G6.C1): Codex text generation in a Bridgecode project reads no project instruction
# file (the policy stays with the root); an ordinary project keeps its AGENTS.md.
cd "$(dirname "$0")/../../apps/server" && npx vp test run --reporter=verbose src/textGeneration/CodexTextGeneration.test.ts -t "RT2 "

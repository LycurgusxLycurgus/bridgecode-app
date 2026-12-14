#!/usr/bin/env bash
# Law G6.C1 (app-464): Codex roots receive the installed AGENTS.md policy once and none of T3's dispatch
# guidance; every edition's policy names only tools and arguments its root has; the policy's engine
# command runs from a root's shell on a PATH with no system Node.
cd "$(dirname "$0")/../../apps/server" && npx vp test run --reporter=verbose src/bridgecode/codexRoot.test.ts src/bridgecode/rootPolicy.test.ts

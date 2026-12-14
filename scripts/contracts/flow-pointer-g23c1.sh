#!/usr/bin/env bash
# G23.C1: no file the package ships (outside legacy/) names the core-flow design file; each edition policy names the engine's flow command.
cd "$(dirname "$0")/../.." || exit 1
P=apps/desktop/resources/bridgecode
bad=$(grep -rl "bridgecode-core-flow" "$P" --exclude-dir=legacy --exclude-dir=node_modules)
miss=""
for f in "$P/editions/claude/CLAUDE.md" "$P/editions/codex/AGENTS.md" "$P/editions/exp/CLAUDE.md"; do
  grep -q "engine.mjs flow" "$f" || miss="$miss $f"
done
if [ -z "$bad" ] && [ -z "$miss" ]; then echo "PASS G23.C1"; else echo "FAIL G23.C1 names the design file: ${bad:-none}; lacks the flow command:${miss:- none}"; exit 1; fi

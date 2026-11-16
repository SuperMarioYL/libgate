#!/usr/bin/env bash
#
# Print the 40-second demo session: a pinned 基础库, an agent diff, doctor, two
# findings, the fix, a clean rerun. Every command below runs against the shipped
# examples/mini-program project.
#
#   bash docs/demo.sh                     # print the session in this terminal
#   asciinema rec -f asciicast-v2 assets/demo.cast --command "bash docs/demo.sh"
#
# Requires a build (npm run build); asciinema only for the recording.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CLI="$ROOT/dist/cli.js"
DEMO_ROOT="${TMPDIR:-/tmp}/libgate-demo"
WORK="$DEMO_ROOT/nearby-shops"

if [ ! -f "$CLI" ]; then
  echo "no build at $CLI; run npm run build first" >&2
  exit 1
fi

rm -rf "$DEMO_ROOT"
mkdir -p "$WORK/bin"
trap 'rm -rf "$DEMO_ROOT"' EXIT
cp -R "$ROOT/examples/mini-program/." "$WORK/"
# The demo calls the binary by its shipped name, resolved from a local build.
printf '#!/bin/sh\nexec node "%s" "$@"\n' "$CLI" > "$WORK/bin/libgate"
chmod +x "$WORK/bin/libgate"
export PATH="$WORK/bin:$PATH"
cd "$WORK"

# The working tree holds what the agent wrote; agent.diff is the review artefact.
git apply agent.diff

say() { printf '\n\033[1;32m$\033[0m %s\n' "$*"; sleep 1.2; }

say "cat project.config.json"
cat project.config.json
sleep 4

say "cat agent.diff"
cat agent.diff
sleep 6

say "libgate doctor"
libgate doctor
sleep 4

say "libgate check --diff agent.diff"
libgate check --diff agent.diff
echo "exit $?"
sleep 6

say "git apply agent-fixed.diff && cat app.json"
git apply agent-fixed.diff && cat app.json
sleep 4

say "libgate check --diff agent-fixed.diff"
libgate check --diff agent-fixed.diff
echo "exit $?"
sleep 6

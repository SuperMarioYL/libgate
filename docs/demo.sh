#!/usr/bin/env bash
#
# Print the demo session: a pinned 基础库, an agent diff, doctor, two findings, the
# fix, a clean rerun. Every command below runs against the shipped
# examples/mini-program project.
#
#   bash docs/demo.sh                     # print the session in this terminal
#   DEMO_RESULTS=docs/demo-results.json \
#     asciinema rec -f asciicast-v2 assets/demo.cast --command "bash docs/demo.sh"
#
# With DEMO_RESULTS set, the same run also writes the step-by-step transcript, so the
# cast and docs/demo-results.json describe one session rather than two.
#
# Requires a build (npm run build); asciinema only for the recording.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CLI="$ROOT/dist/cli.js"
DEMO_ROOT="${TMPDIR:-/tmp}/libgate-demo"
WORK="$DEMO_ROOT/nearby-shops"
STEPS="$DEMO_ROOT/steps"

if [ -n "${DEMO_RESULTS:-}" ]; then
  case "$DEMO_RESULTS" in
    /*) RESULTS="$DEMO_RESULTS" ;;
    *) RESULTS="$ROOT/$DEMO_RESULTS" ;;
  esac
else
  RESULTS=""
fi

if [ ! -f "$CLI" ]; then
  echo "no build at $CLI; run npm run build first" >&2
  exit 1
fi

rm -rf "$DEMO_ROOT"
mkdir -p "$WORK/bin" "$STEPS"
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

# step <index> <command> [show-exit]
# Prints the command, runs it from the demo project, and stores command, output, and
# exit code for the optional results file.
step() {
  local index="$1" command="$2" show_exit="${3:-}"
  say "$command"
  printf '%s' "$command" > "$STEPS/$index.command"
  bash -c "$command" > "$STEPS/$index.out" 2>&1
  local code=$?
  printf '%s' "$code" > "$STEPS/$index.code"
  cat "$STEPS/$index.out"
  [ -n "$show_exit" ] && echo "exit $code"
  return 0
}

step 1 "cat project.config.json"
sleep 4

step 2 "cat agent.diff"
sleep 6

step 3 "libgate doctor"
sleep 4

step 4 "libgate check --diff agent.diff" show-exit
sleep 6

step 5 "git apply agent-fixed.diff && cat app.json"
sleep 4

step 6 "libgate check --diff agent-fixed.diff" show-exit
sleep 6

if [ -n "$RESULTS" ]; then
  node - "$STEPS" "$RESULTS" "$WORK" "$ROOT" <<'JS'
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const [stepsDir, outPath, work, root] = process.argv.slice(2);
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const steps = [];
for (let index = 1; ; index += 1) {
  const command = path.join(stepsDir, `${index}.command`);
  if (!fs.existsSync(command)) break;
  steps.push({
    index,
    command: fs.readFileSync(command, 'utf8'),
    output: fs.readFileSync(path.join(stepsDir, `${index}.out`), 'utf8'),
    exitCode: Number(fs.readFileSync(path.join(stepsDir, `${index}.code`), 'utf8')),
  });
}

const record = {
  product: pkg.name,
  version: pkg.version,
  recordedAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  kind: 'asciinema',
  cast: 'assets/demo.cast',
  recordingScript: 'docs/demo.sh',
  environment: {
    node: process.version,
    platform: `${process.platform} ${os.arch()}`,
  },
  project: {
    // The CLI prints the physical cwd; realpath keeps this record in step with it.
    path: fs.realpathSync(work),
    source: 'examples/mini-program (synthetic mini-program project shipped with the repo)',
    libVersion: '2.19.4',
    dataVersion: JSON.parse(fs.readFileSync(path.join(root, 'data/wx-api-index.json'), 'utf8')).dataVersion,
  },
  steps,
};

fs.writeFileSync(outPath, JSON.stringify(record, null, 2) + '\n');
JS
  echo "wrote ${RESULTS#"$ROOT/"}"
fi

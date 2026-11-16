**English** | [简体中文](./README.zh-CN.md)

<picture>
  <source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset="assets/hero-narrow-dark.svg">
  <source media="(max-width: 700px)" srcset="assets/hero-narrow-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg">
  <img src="assets/hero-light.svg" width="1000" alt="libgate — a diff enters a gate labelled wx. at libVersion 2.19.4, and wx.getFuzzyLocation is stopped with the note that it needs 2.25.0.">
</picture>

<div align="center">
  <img src="https://readme-typing-svg.demolab.com?font=Noto+Sans&weight=600&size=20&pause=1600&color=07C160&center=true&vCenter=true&width=760&height=44&lines=Your+agent+writes+the+call.+Your+pin+says+no.;libgate+names+it+on+the+diff%2C+before+the+simulator;offline+%C2%B7+no+auto-fix+%C2%B7+WeChat+native+only" alt="Your agent writes the call. Your pin says no. libgate names it on the diff, before the simulator.">
</div>

**Claude Code and Cursor write mini-program pages against the API generation their training data remembers, not the 基础库 (base library) your `project.config.json` pins — and often without the privacy declaration the platform now requires. libgate reads the agent's diff, matches every added `wx.*` call to your declared `libVersion` and every 隐私接口 use to your repo-visible privacy declarations, and reports the mismatch at review time instead of at upload time.**

[![ci](https://img.shields.io/github/actions/workflow/status/SuperMarioYL/libgate/ci.yml?style=flat-square&label=ci)](https://github.com/SuperMarioYL/libgate/actions/workflows/ci.yml)
[![release](https://img.shields.io/github/v/release/SuperMarioYL/libgate?style=flat-square)](https://github.com/SuperMarioYL/libgate/releases)
[![node](https://img.shields.io/badge/node-%E2%89%A522-3C873A?logo=node.js&logoColor=white&style=flat-square)](https://nodejs.org)
[![runtime](https://img.shields.io/badge/runtime-offline-0A8F4C?style=flat-square)](#configuration)
[![license](https://img.shields.io/badge/license-MIT-07C160?style=flat-square)](LICENSE)

`v0.1.0` · [recorded demo](docs/demo-results.json) · [ten-minute quickstart](#quickstart)

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/alert-triangle.svg" height="18" alt=""> Why

A mini-program is written against a pinned platform surface. `project.config.json` names a concrete `libVersion`, the 基础库 that will actually run the code on a user's phone, and `app.json` may name the location interfaces the project asks permission for. Both are hard ceilings, and both live in the repository.

An agent does not read them. It writes `wx.getFuzzyLocation` because that is the call it learned for fuzzy location, even though the API arrived in 2.25.0 and this project pins 2.19.4. It writes `wx.chooseAddress` without adding `chooseAddress` to `requiredPrivateInfos`, because the declaration is a platform rule with no analogue in the web corpora these models were trained on. Nothing in the loop compares the diff to the two declarations.

The available feedback arrives late and one call at a time. The simulator surfaces an unavailable API only when a branch actually runs against the selected base library, so a call behind a route nobody opened stays invisible. Typings validate against the newest definitions, not your pin. An upload or a review rejection reports the problem after the work is done, in a place that is not the diff.

libgate asks the review-time question directly: **does this diff stay inside the version and declarations this repository targets?** It answers per call site, on added lines only, offline, and exits non-zero so a pipe or a CI job can enforce it. It never edits the code — a checker that rewrites agent output hides the disagreement you need to see.

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/sitemap.svg" height="18" alt=""> How it works

<picture>
  <source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset="assets/architecture-narrow-dark.svg">
  <source media="(max-width: 700px)" srcset="assets/architecture-narrow-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-dark.svg">
  <img src="assets/architecture-light.svg" width="1000" alt="Architecture: the diff, project config and committed API index feed src/diff/parse.ts, src/config/target.ts and src/wxdata/index.ts; those results feed src/check/rules.ts and src/report/render.ts, which prints a table or JSON and exits 0, 1 or 2.">
</picture>

One Node process, four pure stages, no network call and no git subprocess:

- [`src/diff/parse.ts`](src/diff/parse.ts) reads a unified diff from stdin or a file and keeps only added lines in `.js` / `.ts` files. New-file line numbers come from the hunk headers. Comments, string literals and the literal text of template literals are masked before `wx.<name>(` is matched, so an API named in a comment is not a finding; `${...}` interpolations are code and are.
- [`src/config/target.ts`](src/config/target.ts) resolves the project target. `project.private.config.json` overrides `project.config.json`, so a private `libVersion` wins. A concrete `x.y.z` is required; `latest`, `trial`, `widelyUsed` in either file, or no `libVersion` at all, exits 2 because nothing downstream can be parameterized. `requiredPrivateInfos` is read from `app.json`, honouring `miniprogramRoot`.
- [`src/wxdata/index.ts`](src/wxdata/index.ts) loads the committed [`data/wx-api-index.json`](data/wx-api-index.json) and compares versions numerically. The index is generated from the pinned `miniprogram-api-typings` package by [`scripts/build-index.mjs`](scripts/build-index.mjs); runtime never touches the network.
- [`src/check/rules.ts`](src/check/rules.ts) owns all four rules and their severities; [`src/report/render.ts`](src/report/render.ts) knows nothing about `wx.*` and renders the grouped table or `--json`.

One call site gets one finding. The version gate is decided first: a call that does not exist at the pinned version cannot run at all, so the privacy rules report on the next run once the call is version-safe.

The API index records what the typings actually publish, and the tallies are measurements rather than assumptions: in the shipped index, 505 members are classified as 427 with a top-level `需要基础库` minimum, 55 with only a plugin-scoped minimum, and 23 with no annotation. A member with no usable annotation is never treated as available at your pin — it becomes an advisory, not a silent pass.

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/download.svg" height="18" alt=""> Install

Node 22 or newer. No native dependencies.

```bash
npm install --save-dev libgate
```

From a clone, if you want the example project that ships with the repo:

```bash
git clone https://github.com/SuperMarioYL/libgate.git
cd libgate
npm ci
npm run build
```

The build writes `dist/cli.js`; `npx libgate` resolves the same binary from `node_modules/.bin` once the package is installed.

On the machine that maintains the index, `npm run data:build` regenerates it from the pinned typings package and `npm run data:check` fails on drift. Neither command is needed to use the CLI.

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/terminal-2.svg" height="18" alt=""> Quickstart

The repo ships a small, synthetic mini-program at [`examples/mini-program`](examples/mini-program): `libVersion` 2.19.4, an empty `requiredPrivateInfos`, and an `agent.diff` that adds fuzzy location and an address picker. Every command below runs against it from the repository root.

**1. See what the repository targets.** No install step beyond the build above:

```bash
node dist/cli.js doctor --project examples/mini-program
```

```
libgate doctor
  project               /tmp/libgate-quickstart/libgate/examples/mini-program
  libVersion            2.19.4 from project.config.json
  requiredPrivateInfos  (none declared)
  index dataVersion     2026.11.1
  index retrievedAt     2026-11-16 (0 days ago)
  index source          miniprogram-api-typings@5.3.1 (MIT)
  index members         505 annotated 427 · plugin-only 55 · unannotated 23
```

`doctor` exits 0 when both the target and the index are usable, and 2 when the repository does not pin a concrete version. Paths differ on your machine; macOS resolves `/tmp` to `/private/tmp`.

**2. Check the agent's diff:**

```bash
node dist/cli.js check --diff examples/mini-program/agent.diff --project examples/mini-program
```

```
pages/address/index.js
   13  wx.chooseAddress     privacy-undeclared  add "chooseAddress" to app.json requiredPrivateInfos
pages/nearby/index.js
   10  wx.getFuzzyLocation  not-in-libVersion   needs 2.25.0, project pins 2.19.4
2 violations · 24 added lines · wx index 2026.11.1 · libVersion 2.19.4
```

Exit code 1, because both findings are violations. The line numbers are the new-file lines a reviewer sees, derived from the hunk headers rather than from offsets inside the patch.

**3. Fix the call and the declaration, then rerun.** The demo script does this in a temporary copy so the example stays clean:

```bash
bash docs/demo.sh
```

It prints the pinned config, the diff, `doctor`, the two findings with exit 1, the fix (`wx.getLocation` plus `requiredPrivateInfos: ["getLocation", "chooseAddress"]`), and the clean rerun:

```
0 violations · 1 added line · wx index 2026.11.1 · libVersion 2.19.4
```

Exit code 0. The same run is recorded as [`assets/demo.cast`](assets/demo.cast): `asciinema play assets/demo.cast`.

**In your own repository,** the check is one pipe. `--project` defaults to the current directory:

```bash
git diff | npx libgate check --diff -
```

Add `--json` for a machine-readable report. A clean diff prints only the summary line and exits 0.

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/route.svg" height="18" alt=""> What it checks

<picture>
  <source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset="assets/process-narrow-dark.svg">
  <source media="(max-width: 700px)" srcset="assets/process-narrow-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="assets/process-dark.svg">
  <img src="assets/process-light.svg" width="1000" alt="Process: only added .js and .ts lines are read; comments and strings are masked; literal wx calls are matched; the version gate and then the privacy gate produce findings. A lower lane lists what is not inspected.">
</picture>

| Situation | Outcome | Severity | Exit |
| --- | --- | --- | --- |
| The `需要基础库` minimum published for the member is above your `libVersion` | `not-in-libVersion` — needs 2.25.0, project pins 2.19.4 | violation | 1 |
| A location interface is called but missing from `app.json` `requiredPrivateInfos` | `privacy-undeclared` — add `"chooseAddress"` to `requiredPrivateInfos` | violation | 1 |
| The member is absent from the committed API index | `unknown-to-table` — availability at your pin cannot be verified | advisory | unchanged |
| The member is indexed but has no published minimum | `unknown-version` — no published min-version annotation | advisory | unchanged |

The eight `requiredPrivateInfos` keys are the repo-decidable ones: `getFuzzyLocation`, `getLocation`, `onLocationChange`, `startLocationUpdate`, `startLocationUpdateBackground`, `chooseLocation`, `choosePoi`, `chooseAddress`. Every other privacy-classified interface — `wx.getClipboardData`, `wx.chooseMedia`, `wx.getUserProfile`, and the rest of the platform's 隐私接口 mapping — is an advisory that names what the interface collects, because its 《隐私保护指引》 declaration lives in the MP admin console and is not visible from the repository. The same applies to `wx.authorize` calls with a literal privacy scope.

<picture>
  <source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset="assets/capabilities-narrow-dark.svg">
  <source media="(max-width: 700px)" srcset="assets/capabilities-narrow-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="assets/capabilities-dark.svg">
  <img src="assets/capabilities-light.svg" width="1000" alt="Four outcomes around one check run: not-in-libVersion and privacy-undeclared are violations; unknown-to-table and unknown-version are advisories. Outputs are a table, JSON, and exit codes 0, 1 or 2.">
</picture>

Advisories never fail the run. They are the honest boundary of what a repository can prove.

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/list-check.svg" height="18" alt=""> What it deliberately does not do

- **No auto-fix.** libgate reports; it never rewrites the agent's code. Use the finding to decide between raising the pin and changing the call.
- **No simulator, compile, upload or 体验版 check.** It never boots the app. Whether the package is ready to ship is a different question.
- **WeChat native only.** No 支付宝/抖音/百度 mini-programs, no uni-app or Taro targets, no H5.
- **Literal call sites only.** `const w = wx`, `wx[name]()` and re-exports are not resolved.
- **Added lines in `.js` / `.ts` only.** Deleted and context lines are not judged; WXML, WXSS, JSON and `wx.cloud.*` client calls are out of scope.
- **Repo-visible declarations only.** The console 《隐私保护指引》 cannot be verified, which is exactly why the non-location privacy rules are advisories.

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/settings.svg" height="18" alt=""> Configuration

**Target resolution.** `project.private.config.json` overrides `project.config.json` key by key. A concrete `libVersion` from either file is accepted; a symbolic `latest` / `trial` / `widelyUsed`, or no `libVersion`, exits 2 with a message to pin a version. `miniprogramRoot` from either file is honoured when locating `app.json`.

**Commands.**

| Command | What it does |
| --- | --- |
| `libgate doctor [--project <dir>]` | Prints the resolved target and the index provenance. Exit 0 or 2. |
| `libgate check --diff <path\|-> [--project <dir>] [--json]` | Judges added call sites. Exit 0, 1 or 2. |
| `npm run data:build` | Regenerates `data/wx-api-index.json` from the pinned typings package, offline. |
| `npm run data:check` | Regenerates in memory and fails if the committed file drifts. |

**Exit codes.** 0 means the diff is clean, or the only findings are advisories. 1 means at least one violation. 2 means nothing could be checked — no concrete target, an unreadable diff, or an unusable index.

**`--json`** prints one document with `exitCode`, `error`, `libVersion`, `libVersionSource`, `dataVersion`, `addedLines`, `callSites`, `violations`, `advisories`, and `findings`. Findings keep diff order and their field names are the CLI contract.

**Data provenance.** The index records `dataVersion`, `retrievedAt`, the source package and version, its MIT licence, source URLs, and the annotated / plugin-only / unannotated tallies. `doctor` warns when the table is more than 180 days old. Refreshing is a maintainer step: bump the exact `miniprogram-api-typings` devDependency, run `npm run data:build`, review the JSON diff, bump `dataVersion` and `retrievedAt`, commit. See [docs/architecture.md](docs/architecture.md) and [docs/rules.md](docs/rules.md) for the data model and each rule.

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/binary-tree.svg" height="18" alt=""> Roadmap

`0.1` is the review-time gate: target resolution, the four rules, the table, `--json`, and the recorded demo. What comes next is maintenance, not a feature rush:

- Keep the index current with each `miniprogram-api-typings` release, and review the privacy overlay when the platform's 隐私接口 mapping changes.
- Publish the data-refresh diff with each release, so the index can be audited rather than trusted.
- Keep the rule set small. If the check becomes noisy on real diffs, the fix is a better table, not more switches.

There are no plans for auto-fix, a simulator or upload gate, non-WeChat targets, a custom rule DSL, a hosted service, or an editor integration. Those are deliberate exclusions, not backlog.

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/license.svg" height="18" alt=""> License

MIT. See [LICENSE](LICENSE).

<p align="center"><sub><a href="./LICENSE">MIT</a> © 2026 SuperMarioYL</sub></p>

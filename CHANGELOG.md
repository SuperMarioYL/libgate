# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-20

Fixes the failure modes found while running libgate against agent-written diffs and
repositories whose index or diff input is damaged. The command-line interface, rules and
exit-code contract from 0.1.0 are unchanged.

### Fixed

- `libgate check --json` now emits one JSON failure document with `exitCode` 2, zero counts,
  `findings: []` and the error message when `--diff` is missing or the diff stream cannot be
  read. Human mode keeps the `error: ...` line on stderr with empty stdout and exits 2.
- The unified-diff parser consumes each hunk by the old and new line counts in its header, so
  an added line that begins with `++` is treated as code instead of a new-file header.
- Comment and template-literal mask state now carries across hunks in the same file, and the
  first hunk is seeded from the new-file content above its context when the project directory
  is available. Constructs opened above the hunk context no longer produce false findings.
- Regex literals are masked by the line lexer, including escapes and character classes, so
  quotes, `//` and call-like text inside a regex cannot hide a real call or create a bogus
  one; division expressions keep their existing handling.
- Non-diff input, unexpected lines outside hunks, malformed hunk headers and truncated hunks
  are rejected with a parse error. `check` reports exit 2 instead of a clean run; empty input
  remains a valid clean diff.
- `npm run data:build` writes the API index through a sibling temporary file and renames it
  into place, and it regenerates successfully when the existing index is truncated or
  unreadable instead of aborting with a parse error.
- API index validation recomputes the annotated, plugin-only and unannotated tallies from the
  `apis` records and rejects an index with empty `apis` or `privacy` maps or zero annotated
  APIs.
- Release metadata is aligned at 0.2.0 across `VERSION`, `package.json`, `package-lock.json`,
  `CHANGELOG.md`, both READMEs, `docs/demo-results.json` and `web/site.json`.

### Notes

- The recorded demo and its step-by-step transcript were regenerated from the current CLI
  against `examples/mini-program`.
- Expanded regression coverage for the CLI failure paths, diff parsing (hunk counts, carried
  masks, regex literals, malformed input), atomic index rebuilds and version lockstep; the
  suite now has 89 tests.

## [0.1.0] - 2026-11-16

First release. libgate 0.1.0 checks the added lines of a WeChat mini-program diff against the
基础库 version the project pins and the privacy declarations the repository can see. It reports;
it never edits code, never runs the app, and never touches the network.

### Added

- `libgate doctor` resolves the effective `libVersion` from `project.config.json`, with
  `project.private.config.json` taking precedence, prints the `requiredPrivateInfos` declared in
  `app.json` (honouring `miniprogramRoot`), and prints the API index version, retrieval date, source
  package, and member coverage. It exits 2 when either file uses a symbolic `latest` / `trial` /
  `widelyUsed` value, when no `libVersion` is declared, or when the index cannot be read.
- `libgate check --diff <path|->` parses a unified diff, keeps only added lines in `.js` / `.ts`
  files, masks comments, strings, and template-literal text, and reports literal `wx.<name>(` call
  sites with new-file line numbers.
- `not-in-libVersion` violations for calls whose published minimum 基础库 is above the pin.
- `privacy-undeclared` violations for the eight location interfaces that `app.json`
  `requiredPrivateInfos` must declare, and advisories for the other privacy-classified interfaces,
  naming the information each collects. `wx.authorize` calls with a literal privacy scope are
  covered through a scope-keyed overlay.
- `unknown-to-table` and `unknown-version` advisories: a member absent from the index, or present
  without a published minimum (including plugin-scoped-only annotations above the pin), is never
  treated as available.
- A grouped human-readable table, a stable `--json` document, and exit codes 0 (clean or
  advisories only), 1 (violations), and 2 (nothing could be checked).
- `data/wx-api-index.json`, generated offline from `miniprogram-api-typings@5.3.1` by
  `scripts/build-index.mjs`, with the 427 annotated / 55 plugin-only / 23 unannotated member
  tallies, `dataVersion` 2026.11.1, provenance, and MIT attribution. `npm run data:check` fails on
  drift; `doctor` warns when the table is more than 180 days old.
- A 37.9-second asciinema demo from one run against the shipped `examples/mini-program` project,
  with the recording script and the step-by-step transcript (`docs/demo-results.json`) generated
  during that recording.
- 63 tests covering target resolution, diff parsing (comments, strings, templates, quoted paths,
  hunk line numbers, authorize scopes in any property order), all four rules, the JSON shape, and
  index provenance.

### Notes

- WeChat native mini-programs only. No auto-fix, simulator, compile, upload, or 体验版 checks; no
  支付宝/抖音/百度 targets, uni-app/Taro, H5, cloud functions, `wx.cloud.*`, plugin APIs, or
  `ext.json`; no alias or dynamic call resolution.
- Only repository-visible privacy declarations are judged. The 《隐私保护指引》 in the MP admin
  console is not visible to any repo-level tool, which is why non-location privacy findings are
  advisories.

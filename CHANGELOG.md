# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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

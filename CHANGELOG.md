# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-11-16

The 0.1.0 scope, in the order it is being built. The entries below describe what this version
covers; they are not an announcement of a published release.

### Added

- Target resolution: `libgate doctor` resolves the pinned 基础库 version from
  `project.config.json`, with `project.private.config.json` taking precedence, prints it together
  with the `requiredPrivateInfos` list declared in `app.json`, and exits 2 for the symbolic values
  `latest` / `trial` / `widelyUsed` or a missing `libVersion`.
- API index generation: `scripts/build-index.mjs` rebuilds `data/wx-api-index.json` offline from the
  pinned `miniprogram-api-typings` package and records the table revision, retrieval date, package
  identity, and the annotated / plugin-only / unannotated member tallies; `npm run data:check`
  fails when the committed table drifts from the typings package.
- libVersion-scoped call check: `git diff | libgate check --diff -` reports every added `wx.*` call
  site whose minimum 基础库 requirement exceeds the declared version, with new-file line numbers
  derived from the diff hunk headers.
- Privacy declarations: location interfaces missing from `app.json` `requiredPrivateInfos` are
  reported as violations, while other privacy-classified interfaces are advisories carrying the
  information they collect.
- Report rendering: the grouped human-readable table, a stable `--json` shape, and the summary line
  with violation counts, the API index version, and the resolved libVersion.

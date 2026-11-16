# Rules

Four rules, two severities. One call site produces at most one finding.

## Precedence

The first rule that applies decides the site:

1. `unknown-to-table` — the member is absent from the index, so there is nothing to
   compare.
2. `not-in-libVersion` — a published minimum is above the pin. This preempts every
   privacy rule: the call cannot run, so its declaration is not yet the question.
3. `privacy-undeclared` — a declaration rule applies: a location key missing from
   `requiredPrivateInfos` (violation), or a console-declared interface / literal
   `wx.authorize` scope (advisory).
4. `unknown-version` — the member is indexed without a usable minimum, and no earlier
   rule decided the site.

Concretely: `wx.choosePoi` is indexed without a minimum and is one of the eight
`requiredPrivateInfos` keys, so an undeclared call is `privacy-undeclared` / violation,
not `unknown-version`. `wx.chooseMedia` at a pin below its 2.10.0 minimum is
`not-in-libVersion` / violation, before its console advisory is considered. An
unannotated member is `unknown-version` / advisory only when neither a version violation
nor a declaration rule fires.

The sections below describe each rule and its severity; they are not in precedence
order.

## violation · `not-in-libVersion`

The typings publish a minimum 基础库 for the member and it is above the project's
`libVersion`. The call cannot run on the version this project targets.

```text
pages/nearby/index.js
   10  wx.getFuzzyLocation  not-in-libVersion   needs 2.25.0, project pins 2.19.4
```

This is a violation because both sides of the comparison are repo-decidable: the
annotation comes from the committed index, the pin comes from `project.config.json` (or
the private override). The finding carries the API doc page from the JSDoc when the
index has one.

## violation · `privacy-undeclared`

The member is one of the eight location interfaces that `app.json`
`requiredPrivateInfos` can declare, and the project has not declared it.

```text
pages/address/index.js
   13  wx.chooseAddress     privacy-undeclared  add "chooseAddress" to app.json requiredPrivateInfos
```

The eight keys are `getFuzzyLocation`, `getLocation`, `onLocationChange`,
`startLocationUpdate`, `startLocationUpdateBackground`, `chooseLocation`, `choosePoi`,
and `chooseAddress`. This is a violation because the declaration is in the repository:
a missing key is a definite omission, not a missing fact.

## advisory · `unknown-to-table`

The index has no entry for the member, so there is no published minimum to compare.

```text
    3  wx.notARealApi   unknown-to-table  not in the 2026.11.1 API index; availability at 2.19.4 cannot be verified
```

It is an advisory rather than a pass because absence from the table is not evidence that
the call is available at the pin. It is not a violation because the table can genuinely
lag the platform: the typings may not describe a member that exists, or the member may
come from a plugin.

## advisory · `unknown-version`

The member is indexed but carries no usable minimum.

```text
    4  wx.clearStorage  unknown-version   no published min-version annotation; 2.19.4 cannot be verified
```

Two shapes produce this rule:

- **No annotation at all.** The typings have the member but publish neither a
  `需要基础库` nor a plugin-scoped line.
- **Plugin-scoped only, and above the pin.** `在插件中使用：需要基础库 x.y.z` proves the
  member existed by `x.y.z` in the plugin runtime but says nothing about the base-library
  minimum. If the plugin minimum is at or below the pin the call is treated as safe; if it
  is above, the base-library minimum is unpublished, so the verdict is `unknown-version`.

Treating an unannotated member as available would be the silent pass this tool exists to
avoid.

## Why the privacy split

The platform classifies more interfaces than `app.json` can declare. `wx.getClipboardData`,
`wx.chooseMedia`, `wx.getUserProfile`, `wx.authorize` with a privacy scope, and the rest
of the official 隐私接口 mapping are governed by the 《隐私保护指引》 configured in the MP
admin console. That declaration is not in the repository, so libgate can only report the
interface and what it collects:

```text
    3  wx.getClipboardData  privacy-undeclared  collects 你的剪切板; the 《隐私保护指引》 declaration lives in the MP console, not in app.json
    4  wx.authorize         privacy-undeclared  scope.userLocation collects 你的位置信息; the 《隐私保护指引》 declaration lives in the MP console, not in app.json
```

The same is true for `wx.authorize({ scope: 'scope.userLocation' })`: the scope-keyed
overlay supplies what it collects, and once the call is version-safe the finding is
always an advisory. A literal scope is required; a computed one is out of scope for
v0.1. The property may appear anywhere in the object — `wx.authorize({ success() {},
scope: 'scope.userLocation' })` is read the same way. The scan is line-local, like the
rest of the parser: the options-object literal must sit on the same added line as the
call. A multi-line options object is not yet classified — the call site is still
enumerated, but no scope is attached and no advisory is produced.

## What is not a finding

- A call in a comment, a string, or the text part of a template literal.
- A call on a deleted line, or on a context line: only added lines are judged.
- A call in `.wxml`, `.wxss`, `.json`, or a non-`.js`/`.ts` file.
- `wx.cloud.*` calls, plugin APIs, `ext.json`, and cloud functions.
- An alias (`const w = wx; w.getFuzzyLocation()`) or a computed member
  (`wx[name]()`): the parser matches literal `wx.<name>(` call sites only.
- An already-declared location interface: `requiredPrivateInfos` satisfies
  `privacy-undeclared` for that member.

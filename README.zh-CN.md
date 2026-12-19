[English](./README.md) | **简体中文**

<picture>
  <source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset="assets/hero-narrow-dark.svg">
  <source media="(max-width: 700px)" srcset="assets/hero-narrow-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg">
  <img src="assets/hero-light.svg" width="1000" alt="libgate — 一份 diff 进入标着 wx. 和 libVersion 2.19.4 的闸门,wx.getFuzzyLocation 被拦下,提示它需要 2.25.0。">
</picture>

<div align="center">
  <img src="https://readme-typing-svg.demolab.com?font=Noto+Sans+SC&weight=600&size=20&pause=1600&color=07C160&center=true&vCenter=true&width=760&height=44&lines=%E6%99%BA%E8%83%BD%E4%BD%93%E5%86%99%E4%B8%8B%E7%9A%84%E8%B0%83%E7%94%A8%2C%E5%85%88%E5%AF%B9%E4%B8%80%E9%81%8D%E9%A1%B9%E7%9B%AE%E9%92%89%E4%BD%8F%E7%9A%84%E5%9F%BA%E7%A1%80%E5%BA%93%3B%E5%9C%A8%20diff%20%E9%87%8C%E6%8A%A5%E5%87%BA%E6%9D%A5%2C%E8%80%8C%E4%B8%8D%E6%98%AF%E7%AD%89%E4%B8%8A%E4%BC%A0%E6%89%8D%E6%8A%A5%3B%E7%A6%BB%E7%BA%BF%20%C2%B7%20%E4%B8%8D%E6%94%B9%E4%BB%A3%E7%A0%81%20%C2%B7%20%E5%8F%AA%E6%94%AF%E6%8C%81%E5%BE%AE%E4%BF%A1%E5%8E%9F%E7%94%9F%E5%B0%8F%E7%A8%8B%E5%BA%8F" alt="智能体写下的调用,先对一遍项目钉住的基础库;在 diff 里报出来,而不是等上传才报;离线 · 不改代码 · 只支持微信原生小程序">
</div>

**Claude Code 和 Cursor 写小程序页面时,用的是训练数据里记得的 API,不是你 `project.config.json` 钉住的 基础库,也常常漏掉平台现在要求的隐私声明。libgate 直接读智能体产出的 diff,把每一处新增的 `wx.*` 调用对到你声明的 `libVersion`,把每一处 隐私接口 对到仓库里能看到的隐私声明,让版本不匹配在代码审查时就暴露,而不是拖到上传时才失败。**

[![ci](https://img.shields.io/github/actions/workflow/status/SuperMarioYL/libgate/ci.yml?style=flat-square&label=ci)](https://github.com/SuperMarioYL/libgate/actions/workflows/ci.yml)
[![release](https://img.shields.io/github/v/release/SuperMarioYL/libgate?style=flat-square)](https://github.com/SuperMarioYL/libgate/releases)
[![node](https://img.shields.io/badge/node-%E2%89%A522-3C873A?logo=node.js&logoColor=white&style=flat-square)](https://nodejs.org)
[![runtime](https://img.shields.io/badge/runtime-offline-0A8F4C?style=flat-square)](#配置)
[![license](https://img.shields.io/badge/license-MIT-07C160?style=flat-square)](LICENSE)

`v0.2.0` · [演示记录](docs/demo-results.json) · [十分钟上手](#快速开始)

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/alert-triangle.svg" height="18" alt=""> 为什么

小程序的运行面是被钉死的。`project.config.json` 里写着一个具体的 `libVersion`,也就是用户手机上真正会跑的那版 基础库;`app.json` 里可能列着项目申请的位置接口。这两个都是硬上限,而且都放在仓库里。

智能体不会先读它们。它按自己学到的写法敲下 `wx.getFuzzyLocation`,可这个接口到 2.25.0 才有,而这个项目钉在 2.19.4;它写下 `wx.chooseAddress`,却不会顺手把 `chooseAddress` 加进 `requiredPrivateInfos`,因为这条平台规则在这些模型熟悉的 Web 语料里没有对应物。整个流程里没有任何一步拿 diff 去和这两份声明比对。

现有反馈来得又晚又碎。模拟器只有在某条分支真的按所选基础库跑起来时,才会暴露一个不可用的 API —— 没人点开的页面里的调用就一直隐形。类型定义校验的是最新定义,不是你的钉版。上传失败或审核驳回会告诉你问题,但那时工作已经做完,而且信息不在 diff 里。

libgate 把审查时该问的问题直接问出来:**这份 diff 有没有越出这个仓库钉住的版本和声明?** 它按调用点回答,只看新增行,离线运行,发现违规就以非零码退出,所以能直接接进管道或 CI。它从不改代码 —— 一个顺手改写智能体产出的检查器,会把需要你判断的分歧藏起来。

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/sitemap.svg" height="18" alt=""> 工作原理

<picture>
  <source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset="assets/architecture-narrow-dark.svg">
  <source media="(max-width: 700px)" srcset="assets/architecture-narrow-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-dark.svg">
  <img src="assets/architecture-light.svg" width="1000" alt="架构:diff、项目配置和提交进仓库的 API 索引分别进入 src/diff/parse.ts、src/config/target.ts 和 src/wxdata/index.ts,结果再交给 src/check/rules.ts 与 src/report/render.ts,输出表格或 JSON,退出码为 0、1 或 2。">
</picture>

一个 Node 进程,四个确定性阶段:不发网络请求,也不产生 git 副作用:

- [`src/diff/parse.ts`](src/diff/parse.ts) 从标准输入或文件读 unified diff,只保留 `.js` / `.ts` 文件里的新增行,行号由 hunk 头算出,是 new-file 行号。匹配 `wx.<name>(` 之前,注释、字符串字面量和模板字面量的文本部分会先被抹掉,所以注释里提到的 API 不算发现;而模板里的 `${...}` 插值是代码,会被检查。
- [`src/config/target.ts`](src/config/target.ts) 负责解析项目目标。`project.private.config.json` 会逐键覆盖 `project.config.json`,私有文件里的 `libVersion` 优先。必须是一个具体的 `x.y.z`;任一文件里写 `latest`、`trial`、`widelyUsed`,或者根本没有 `libVersion`,都以退出码 2 结束,因为下游没有可参数化的东西。`requiredPrivateInfos` 从 `app.json` 读取,并遵循 `miniprogramRoot`。
- [`src/wxdata/index.ts`](src/wxdata/index.ts) 加载提交进仓库的 [`data/wx-api-index.json`](data/wx-api-index.json),按数字比较版本。索引由 [`scripts/build-index.mjs`](scripts/build-index.mjs) 从钉住的 `miniprogram-api-typings` 包生成;运行时永远不联网。
- [`src/check/rules.ts`](src/check/rules.ts) 拥有全部四条规则和它们的严重级别;[`src/report/render.ts`](src/report/render.ts) 完全不懂 `wx.*`,只负责输出分组表格或 `--json`。

一个调用点只出一条发现,按下面的顺序判定。索引里没有这个成员时先报 `unknown-to-table`,因为没有可比的东西。否则,发布的最低版本高于钉版就是 `not-in-libVersion` 违规,它优先于所有隐私规则:调用根本跑不起来,声明还不是当下要问的问题。接下来是声明规则;`unknown-version` 只是兜底 —— 只有当索引、版本、声明三类规则都没有结论时才报。每种情况见[结果表](#检查什么)。

索引记录的是类型定义里真实发布的内容,三个计数是量出来的,不是假设:当前索引共 505 个成员,其中 427 个带顶层 `需要基础库` 最低版本,55 个只有插件作用域的版本行,23 个两类注释都没有。没有可用注释的成员绝不会被当成"在你钉的版本上可用" —— 它变成一条提示,而不是静默放行。

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/download.svg" height="18" alt=""> 安装

需要 Node 22 或更高版本,没有原生依赖。libgate 从源码或 GitHub release 的 tarball 安装;它还没有发布到 npm,所以没有 `npm install libgate` 这一步。

从源码安装:

```bash
git clone https://github.com/SuperMarioYL/libgate.git
cd libgate
npm ci
npm run build
node dist/cli.js --help
```

从 release 附带的 tarball 安装:

```bash
curl -LO https://github.com/SuperMarioYL/libgate/releases/download/v0.2.0/libgate-0.2.0.tgz
npm install --save-dev ./libgate-0.2.0.tgz
npx libgate --help
```

构建产物是 `dist/cli.js`;用 tarball 安装后,同一个二进制在 `node_modules/.bin/libgate`。

只有在维护索引的机器上才需要 `npm run data:build`(从钉住的类型定义包重新生成)和 `npm run data:check`(索引漂移时失败)。日常使用 CLI 不需要它们。

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/terminal-2.svg" height="18" alt=""> 快速开始

仓库自带一个合成的示例小程序 [`examples/mini-program`](examples/mini-program):`libVersion` 是 2.19.4,`requiredPrivateInfos` 为空,`agent.diff` 里新增了模糊定位和地址选择。下面每条命令都在仓库根目录直接可跑。

**1. 看仓库钉住了什么。** 除了上面的构建,不需要额外安装:

```bash
node dist/cli.js doctor --project examples/mini-program
```

```
libgate doctor
  project               /tmp/libgate-quickstart/libgate/examples/mini-program
  libVersion            2.19.4 from project.config.json
  requiredPrivateInfos  (none declared)
  index dataVersion     2026.11.1
  index retrievedAt     2026-11-16 (33 days ago)
  index source          miniprogram-api-typings@5.3.1 (MIT)
  index members         505 annotated 427 · plugin-only 55 · unannotated 23
```

目标和索引都可用时,`doctor` 退出 0;仓库没有钉具体版本时退出 2。你机器上的路径会不一样;macOS 上 `/tmp` 会显示为 `/private/tmp`。

**2. 检查智能体的 diff:**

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

两条都是违规,所以退出码是 1。行号是审查者在文件里看到的 new-file 行号,由 hunk 头算出,不是补丁内的偏移。

**3. 改调用和声明,再跑一遍。** 演示脚本会在临时副本里做这件事,保持示例目录干净:

```bash
bash docs/demo.sh
```

它会依次打印钉住的配置、diff、`doctor`、两条发现和退出码 1,然后应用修复(把调用改成 `wx.getLocation`,并在 `requiredPrivateInfos` 里加上 `getLocation` 和 `chooseAddress`),最后是退出码 0 的干净复跑。完整录制(含两条汇总行)见[演示](#演示)。

**在你自己的仓库里**,检查就是一根管道。`--project` 默认是当前目录。装了 release tarball 时用 `npx libgate`,源码构建时用 `node /path/to/libgate/dist/cli.js`:

```bash
git diff | npx libgate check --diff -
```

需要机器可读的结果就加 `--json`。干净的 diff 只打印一行汇总,退出 0。

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/player-play.svg" height="18" alt=""> 演示

录制在 [`assets/demo.cast`](assets/demo.cast),来自 [`docs/demo.sh`](docs/demo.sh) 针对仓库示例项目的一次运行。实测时长 38.0 秒:`asciinema play assets/demo.cast`。这次录制的逐条记录(命令、输出和退出码)在 [`docs/demo-results.json`](docs/demo-results.json)。

修复前,`libVersion` 2.19.4,智能体的 diff 被拦下:

```
2 violations · 24 added lines · wx index 2026.11.1 · libVersion 2.19.4
```

把 `wx.getFuzzyLocation` 换成 `wx.getLocation`,`app.json` 声明 `getLocation` 和 `chooseAddress` 之后:

```
0 violations · 1 added line · wx index 2026.11.1 · libVersion 2.19.4
```

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/route.svg" height="18" alt=""> 检查什么

<picture>
  <source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset="assets/process-narrow-dark.svg">
  <source media="(max-width: 700px)" srcset="assets/process-narrow-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="assets/process-dark.svg">
  <img src="assets/process-light.svg" width="1000" alt="流程:只读取新增的 .js / .ts 行,抹掉注释和字符串,匹配字面量 wx 调用,先过版本闸门再过隐私闸门并产出发现;下方一层列出不检查的内容。">
</picture>

先命中哪一行,就报哪一条;优先级列就是检查的判定顺序。

| 优先级 | 情况 | 发现 | 严重级别 | 退出码 |
| --- | --- | --- | --- | --- |
| 1 | 成员不在提交进仓库的 API 索引里 | `unknown-to-table` —— 无法核实它在你的钉版上是否可用 | advisory | 不变 |
| 2 | 该成员发布的最低 `需要基础库` 高于你的 `libVersion` | `not-in-libVersion` —— needs 2.25.0, project pins 2.19.4 | violation | 1 |
| 3 | 调用了位置接口,但 `app.json` 的 `requiredPrivateInfos` 里没有声明 | `privacy-undeclared` —— add `"chooseAddress"` to `requiredPrivateInfos` | violation | 1 |
| 3 | 其余隐私接口,或带字面量 scope 的 `wx.authorize` | `privacy-undeclared` —— 写明收集什么;后台声明仓库里看不见 | advisory | 不变 |
| 4 | 成员在索引里但没有发布最低版本,且上面几行都没有命中 | `unknown-version` —— 没有发布最小版本注释 | advisory | 不变 |

具体说:`wx.choosePoi` 在索引里但没有发布最低版本,又是那八个键之一,所以未声明时是 `privacy-undeclared` 违规、退出 1,而不是 `unknown-version`;`wx.chooseMedia` 在低于其 2.10.0 最低版本的钉版上是 `not-in-libVersion` 违规、退出 1,轮不到它的后台提示。只有当索引、版本、声明三类规则都没有结论时,无注释成员才落到 `unknown-version`。

`requiredPrivateInfos` 里那八个键是仓库能自己判定的:`getFuzzyLocation`、`getLocation`、`onLocationChange`、`startLocationUpdate`、`startLocationUpdateBackground`、`chooseLocation`、`choosePoi`、`chooseAddress`。其余被平台归为 隐私接口 的调用 —— `wx.getClipboardData`、`wx.chooseMedia`、`wx.getUserProfile`,以及官方映射表上的其他成员 —— 只会得到一条提示,并写明它收集什么信息,因为对应的《隐私保护指引》声明在 MP 管理后台,仓库里看不见。带字面量 scope 的 `wx.authorize` 同理。这条提示属于第 3 档:上面还有版本违规时,版本违规优先。

提示永远不会让检查失败。它们恰好是"仓库能证明什么"的边界。

<picture>
  <source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset="assets/capabilities-narrow-dark.svg">
  <source media="(max-width: 700px)" srcset="assets/capabilities-narrow-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="assets/capabilities-dark.svg">
  <img src="assets/capabilities-light.svg" width="1000" alt="一次检查的四种结果:not-in-libVersion 和 privacy-undeclared 是违规;unknown-to-table 和 unknown-version 是提示。输出为表格、JSON,以及退出码 0、1 或 2。">
</picture>

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/list-check.svg" height="18" alt=""> 有意不做什么

- **不自动修复。** libgate 只报告,从不改写智能体的代码。拿着发现去决定是抬高钉版还是换调用,这个判断留给人。
- **不跑模拟器、编译、上传或体验版检查。** 它从不启动小程序。包能不能发,是另一个问题。
- **只支持微信原生小程序。** 不处理支付宝/抖音/百度小程序,不处理 uni-app、Taro 交叉编译产物,也不处理 H5。
- **只识别字面量调用点。** `const w = wx`、`wx[name]()` 和再导出都不做解析。
- **只看 `.js` / `.ts` 的新增行。** 删除行和上下文行不判;WXML、WXSS、JSON 和 `wx.cloud.*` 客户端调用不在范围内。
- **不检查云函数和服务端代码。** `cloudfunctionRoot` 目录和 `wx-server-sdk` 都不读。
- **不检查插件 API 和 `ext.json`。** 插件实现、插件 API 面以及 `ext.json` 配置都在范围外。
- **不报废弃 API 提示。** libgate 只和钉住的最低版本比对,不会提示某个 API 在该版本上已废弃。
- **只判仓库里可见的声明。** 后台的《隐私保护指引》无法核实,这正是非位置类隐私规则只能是提示的原因。
- **`wx.authorize` 的 scope 只在同一新增行上读取。** 只有选项对象字面量与该调用处在同一新增行时,scope 才会被识别。跨多行的选项对象目前不做分类:调用点仍会被枚举,但不会带上 scope,也不会产生隐私提示。

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/settings.svg" height="18" alt=""> 配置

**目标解析。** `project.private.config.json` 会逐键覆盖 `project.config.json`。任一文件给出具体 `libVersion` 都可以;写成符号值 `latest` / `trial` / `widelyUsed`,或者干脆没有 `libVersion`,退出码 2,并提示去钉一个具体版本。定位 `app.json` 时会遵循任一文件里的 `miniprogramRoot`。

**命令。**

| 命令 | 作用 |
| --- | --- |
| `libgate doctor [--project <dir>]` | 打印解析出的目标和索引来源。退出 0 或 2。 |
| `libgate check --diff <path\|-> [--project <dir>] [--json]` | 判定新增调用点。退出 0、1 或 2。 |
| `npm run data:build` | 离线地从钉住的类型定义包重新生成 `data/wx-api-index.json`。 |
| `npm run data:check` | 在内存里重新生成,与提交的文件有漂移就失败。 |

**退出码。** 0:diff 干净,或者只有提示。1:至少一条违规。2:什么都检查不了 —— 没有具体目标、diff 读不了,或者索引不可用。

**`--json`** 输出一份文档,字段包括 `exitCode`、`error`、`libVersion`、`libVersionSource`、`dataVersion`、`addedLines`、`callSites`、`violations`、`advisories` 和 `findings`。发现按 diff 顺序排列,字段名就是 CLI 契约。

**数据来源。** 索引里记着 `dataVersion`、`retrievedAt`、源包名与版本、MIT 许可、来源 URL,以及 annotated / plugin-only / unannotated 三个计数。索引超过 180 天时,`doctor` 会给出提醒。刷新是维护者步骤:把 `miniprogram-api-typings` 的精确 devDependency 版本调高,跑 `npm run data:build`,审阅 JSON diff,更新 `dataVersion` 和 `retrievedAt`,再提交。数据模型和每条规则见 [docs/architecture.md](docs/architecture.md) 与 [docs/rules.md](docs/rules.md)。

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/binary-tree.svg" height="18" alt=""> 路线图

`0.2` 就是审查时的那道闸:目标解析、四条规则、表格、`--json` 和录制好的演示,并在 0.1 之后加固了 diff 解析器和 CLI 失败路径。后面主要是维护,不是堆功能:

- 跟着每个 `miniprogram-api-typings` 版本刷新索引;平台 隐私接口 映射变化时复核隐私覆盖层。
- 每次发布都带上数据刷新 diff,让索引可以被审计,而不是只能被相信。
- 规则集保持小。真实 diff 上如果误报变多,该改的是数据表,不是加开关。

没有计划做自动修复、模拟器或上传闸、非微信平台、自定义规则 DSL、托管服务或编辑器插件。这些是刻意排除的,不是待办。

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/license.svg" height="18" alt=""> 许可证

MIT,见 [LICENSE](LICENSE)。

<p align="center"><sub><a href="./LICENSE">MIT</a> © 2026 SuperMarioYL</sub></p>

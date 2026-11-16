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

`v0.1.0` · [演示记录](docs/demo-results.json) · [十分钟上手](#快速开始)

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

一个 Node 进程,四个纯函数阶段,不发网络请求,也不起 git 子进程:

- [`src/diff/parse.ts`](src/diff/parse.ts) 从标准输入或文件读 unified diff,只保留 `.js` / `.ts` 文件里的新增行,行号由 hunk 头算出,是 new-file 行号。匹配 `wx.<name>(` 之前,注释、字符串字面量和模板字面量的文本部分会先被抹掉,所以注释里提到的 API 不算发现;而模板里的 `${...}` 插值是代码,会被检查。
- [`src/config/target.ts`](src/config/target.ts) 负责解析项目目标。`project.private.config.json` 会逐键覆盖 `project.config.json`,私有文件里的 `libVersion` 优先。必须是一个具体的 `x.y.z`;任一文件里写 `latest`、`trial`、`widelyUsed`,或者根本没有 `libVersion`,都以退出码 2 结束,因为下游没有可参数化的东西。`requiredPrivateInfos` 从 `app.json` 读取,并遵循 `miniprogramRoot`。
- [`src/wxdata/index.ts`](src/wxdata/index.ts) 加载提交进仓库的 [`data/wx-api-index.json`](data/wx-api-index.json),按数字比较版本。索引由 [`scripts/build-index.mjs`](scripts/build-index.mjs) 从钉住的 `miniprogram-api-typings` 包生成;运行时永远不联网。
- [`src/check/rules.ts`](src/check/rules.ts) 拥有全部四条规则和它们的严重级别;[`src/report/render.ts`](src/report/render.ts) 完全不懂 `wx.*`,只负责输出分组表格或 `--json`。

一个调用点只出一条发现。先判版本:在钉住版本上根本不存在的调用,连跑都跑不起来,所以隐私规则留到调用本身版本安全之后再报。

索引记录的是类型定义里真实发布的内容,三个计数是量出来的,不是假设:当前索引共 505 个成员,其中 427 个带顶层 `需要基础库` 最低版本,55 个只有插件作用域的版本行,23 个两类注释都没有。没有可用注释的成员绝不会被当成"在你钉的版本上可用" —— 它变成一条提示,而不是静默放行。

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/download.svg" height="18" alt=""> 安装

需要 Node 22 或更高版本,没有原生依赖。

```bash
npm install --save-dev libgate
```

想连同仓库里的示例项目一起跑,就从克隆开始:

```bash
git clone https://github.com/SuperMarioYL/libgate.git
cd libgate
npm ci
npm run build
```

构建产物是 `dist/cli.js`;装好包之后,`npx libgate` 解析到的是同一个二进制(来自 `node_modules/.bin`)。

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
  index retrievedAt     2026-11-16 (0 days ago)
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

它会依次打印钉住的配置、diff、`doctor`、两条发现和退出码 1,然后应用修复(把调用改成 `wx.getLocation`,并在 `requiredPrivateInfos` 里加上 `getLocation` 和 `chooseAddress`),最后是干净的复跑:

```
0 violations · 1 added line · wx index 2026.11.1 · libVersion 2.19.4
```

退出码 0。同一次运行录在 [`assets/demo.cast`](assets/demo.cast) 里,用 `asciinema play assets/demo.cast` 回放。

**在你自己的仓库里**,检查就是一根管道。`--project` 默认是当前目录:

```bash
git diff | npx libgate check --diff -
```

需要机器可读的结果就加 `--json`。干净的 diff 只打印一行汇总,退出 0。

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/route.svg" height="18" alt=""> 检查什么

<picture>
  <source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset="assets/process-narrow-dark.svg">
  <source media="(max-width: 700px)" srcset="assets/process-narrow-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="assets/process-dark.svg">
  <img src="assets/process-light.svg" width="1000" alt="流程:只读取新增的 .js / .ts 行,抹掉注释和字符串,匹配字面量 wx 调用,先过版本闸门再过隐私闸门并产出发现;下方一层列出不检查的内容。">
</picture>

| 情况 | 发现 | 严重级别 | 退出码 |
| --- | --- | --- | --- |
| 该成员发布的最低 `需要基础库` 高于你的 `libVersion` | `not-in-libVersion` —— needs 2.25.0, project pins 2.19.4 | violation | 1 |
| 调用了位置接口,但 `app.json` 的 `requiredPrivateInfos` 里没有声明 | `privacy-undeclared` —— add `"chooseAddress"` to `requiredPrivateInfos` | violation | 1 |
| 成员不在提交进仓库的 API 索引里 | `unknown-to-table` —— 无法核实它在你的钉版上是否可用 | advisory | 不变 |
| 成员在索引里,但没有发布最低版本 | `unknown-version` —— 没有发布最小版本注释 | advisory | 不变 |

`requiredPrivateInfos` 里那八个键是仓库能自己判定的:`getFuzzyLocation`、`getLocation`、`onLocationChange`、`startLocationUpdate`、`startLocationUpdateBackground`、`chooseLocation`、`choosePoi`、`chooseAddress`。其余被平台归为 隐私接口 的调用 —— `wx.getClipboardData`、`wx.chooseMedia`、`wx.getUserProfile`,以及官方映射表上的其他成员 —— 只会得到一条提示,并写明它收集什么信息,因为对应的《隐私保护指引》声明在 MP 管理后台,仓库里看不见。带字面量 scope 的 `wx.authorize` 同理。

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
- **只判仓库里可见的声明。** 后台的《隐私保护指引》无法核实,这正是非位置类隐私规则只能是提示的原因。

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

`0.1` 就是审查时的那道闸:目标解析、四条规则、表格、`--json` 和录制好的演示。后面主要是维护,不是堆功能:

- 跟着每个 `miniprogram-api-typings` 版本刷新索引;平台 隐私接口 映射变化时复核隐私覆盖层。
- 每次发布都带上数据刷新 diff,让索引可以被审计,而不是只能被相信。
- 规则集保持小。真实 diff 上如果误报变多,该改的是数据表,不是加开关。

没有计划做自动修复、模拟器或上传闸、非微信平台、自定义规则 DSL、托管服务或编辑器插件。这些是刻意排除的,不是待办。

## <img src="https://cdn.jsdelivr.net/npm/@tabler/icons@3.34.1/icons/outline/license.svg" height="18" alt=""> 许可证

MIT,见 [LICENSE](LICENSE)。

<p align="center"><sub><a href="./LICENSE">MIT</a> © 2026 SuperMarioYL</sub></p>

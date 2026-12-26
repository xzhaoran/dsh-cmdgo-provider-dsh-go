# dsh-cmdgo-provider · DSH Go 原生适配版

把 **CommandCode Go 套餐**接入 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) 的模型供应商插件，并为本仓库增加了 **DSH Go（Android）原生界面**适配。

> 本仓库基于 [`amuer2011/dsh-go-cmdgo-provider`](https://github.com/amuer2011/dsh-go-cmdgo-provider) 0.10.0（其源自 [`Ajwyunsx/dsh-cmdgo-provider`](https://github.com/Ajwyunsx/dsh-cmdgo-provider)）修改，遵循 MIT 许可证。
> 上游面向桌面/Web DSH 的完整说明保留在 [`docs/README.UPSTREAM.md`](docs/README.UPSTREAM.md)。

## ✨ 这个移植版新增了什么

DSH Go 是原生 Flutter 壳，不会渲染第三方插件的网页设置页；直接装原版时点插件设置只会出现「在网页版打开」，跳到的是 DSH 桌面 Web。这个版本通过 `dsh-go-bridge` 的**原生插件协议**（`ctx.dshGo`）在 App 里复刻了 CommandCode Go 控制台，旧版 Web UI 在桌面 DSH 上保持原样。

| DSH Go 原生位置 | 类型 | 实际效果 |
| --- | --- | --- |
| 聊天输入框上方 | `composer.strip` | 实时一行额度，如 `CC 5H 剩$0.93 · 总$6.86`；紧张时转黄/红；点按打开详情面板 |
| 聊天「＋」面板 · 附件网格下方 | `composer.tools` | 原生磁贴 **「CC额度」**，位于内置「本对话 / 上下文 / 权限 / 计划模式」卡片正上方；点开原生额度面板 |
| 对话页头右侧 | `chat.header.actions` | **「CC Go」** 入口，点开原生面板 |
| 设置 / 快捷面板 / 原生面板 | `panels`、`settings.items`、`quickPanel.entries` | **CommandCode Go** 原生面板：账号池、额度、OAuth、计量、缓存台账 |

### 原生面板功能

- **连接状态**：是否已登录、可用账号数、已同步的 Go 模型数、目录同步错误。
- **登录**：OAuth 发起登录、重新打开授权页、复制授权链接、取消登录；授权回调由宿主接收，新账号自动入池并参与轮询、冷却与故障转移。
- **账号汇总**：全部账号月/5H/周剩余合计、额外额度、额度快照覆盖数。
- **理论调用次数**：用实测平均单次消耗估算；样本不足时如实显示「样本不足 / 已计 N 次调用 · M 个样本」，不编单价。
- **额度明细**：每个账号的套餐、状态、凭据引用、最近错误；5H / 周 / 月度三条进度、剩余美元、百分比、重置倒计时；额外额度与是否限滚动窗口。
- **操作**：刷新单账号额度、刷新全部额度、停用/启用账号、确认移除账号、确认清空整个账号池。
- **缓存台账**：本会话 / 最近一次 / 进程内累计 / 最近会话的请求数、缓存读/写 token、命中率。
- **多账号展示**：原生视图预算为 120 节点，详细展开最多 6 个账号；其余账号仍计入全部汇总与理论次数，并显示提示。

## 📱 真机验证

环境：DSH Go **v2.3.3**（`io.github.ccch1mneyyy.dsh_app`），内核 DSH **0.3.0-rc.2**，Node **24.22.3**，arm64 rootfs，`dsh-go-bridge 0.5.0`。

- `dsh-cmdgo-provider 0.11.1-dshgo.1` 启动后原生协议返回 `state:"ok", native:true, issues:[]`，面板 `ready:true, live:true`。
- 对话页头真实渲染「CC Go / 来自 CommandCode Go」；「＋」面板真实出现「CC额度」磁贴。
- 原生面板读出真实账号数据，例如某次实测：`Go · active`、可用模型 70、5H 剩 `$0.99`（67.0%，2h12m 后重置）、周剩 `$2.92`（51.3%，6d15h 后重置）、月度剩 `$6.92`（30.8%，1-26 重置）。
- 点击「刷新额度」后显示 `Go · active · 4s 前更新`，输入框上方额度条同步刷新。

## 📦 安装

### 桌面 DSH

```sh
dsh plugin add github:xzhaoran/dsh-cmdgo-provider-dsh-go
```

面向 DSH `0.3.0-rc.2+`。装完重启 harness，在「Models」页选择 **Command Code Go**，在设置页完成 OAuth 登录。

### DSH Go（Android）

从 [Releases](https://github.com/xzhaoran/dsh-cmdgo-provider-dsh-go/releases) 下载 `dsh-cmdgo-provider-0.11.1-dshgo.1.tgz`，用 DSH Go 运行时里的 `dsh plugin add <tgz>` 安装到 `web` profile 后重启 App。安装后：

1. 聊天输入框上方会显示实时额度条；
2. 点输入框旁「＋」，在附件网格下方点「CC额度」磁贴打开原生面板；
3. 未登录时在面板或页头「CC Go」里点 OAuth 登录。

如需与桌面一致的**上下文压缩路由**，在手机 `web` profile 的 `cordis.patch.yml` 中加入以下配置（同时建议安装 `dsh-compact-suite@2.9.2`）：

```yaml
- id: agent-default-model
  config:
    provider: commandcode
    model: deepseek/deepseek-v4.1-flash
    reasoningEffort: high
- id: compact-suite
  config:
    summarizationProvider: ""   # 留空：跟随当前会话路由，压缩也走 cmdgo
    summarizationModel: ""
    thresholdRatio: 0.8
```

## ⚠️ 已知边界

1. **OAuth 页面由系统浏览器打开**：`https://commandcode.ai/studio/auth/cli` 返回 `X-Frame-Options: DENY` 与 `CSP frame-ancestors 'none'`，无法用 iframe 内嵌；DSH Go 原生协议也只提供 `link` 效果（外部浏览器），没有内嵌 WebView 能力。原生面板点 OAuth 直接打开 CommandCode 授权页本身，不再跳到 DSH 桌面 Web；授权完成自动回到原生界面。
2. **不能改写内置「上下文」行**：DSH Go 的「本对话」卡片是 App 私有 UI。插件使用官方 `composer.tools` 在同一「＋」面板放入「CC额度」磁贴，并用 `composer.strip` 在输入框上方显示实时数值。磁贴本身是静态标签。
3. 本仓库不包含任何用户凭据；OAuth 得到的 API Key 由 DSH 凭据存储保管在设备本地。

## 🧪 开发与测试

```sh
npm test          # 原生视图节点/字节预算、额度条 24 字上限、计量与缓存文案
npm pack          # 生成 dsh-cmdgo-provider-0.11.1-dshgo.1.tgz
```

主要改动：

- `lib/native-ui.js`：新增 DSH Go 原生适配层，纯 JS、零新依赖；
- `lib/index.js`：仅当宿主存在 `dshGo` 服务时注册原生面板、状态条与动作，桌面 DSH 不受影响；
- `package.json`：新增 `dshGo` 清单（面板 / 设置 / 快捷面板 / 页头动作 / composer strip / composer tools）。

原版桌面/网页端功能（Go 模型目录、OAuth、多账号池、额度、HUD、计量、缓存台账、图像输入、工具调用双射与请求形状自愈）保持自上游实现。

## 📄 许可证与致谢

- MIT，见 [`LICENSE`](LICENSE)（Copyright (c) 2026 Ajwyunsx）。
- 上游：[`amuer2011/dsh-go-cmdgo-provider`](https://github.com/amuer2011/dsh-go-cmdgo-provider)、[`Ajwyunsx/dsh-cmdgo-provider`](https://github.com/Ajwyunsx/dsh-cmdgo-provider)。
- DSH Go 原生插件协议：[`ccch1mneyyy/dsh-Go`](https://github.com/ccch1mneyyy/dsh-Go)（`docs/design/native-plugins-protocol.md`、`docs/design/native-plugins-views.md`）。

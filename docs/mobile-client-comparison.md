# DSH Go 与 DSH Remote 移动端架构对比

> 对比基线：2026-12-02 的上游最新主分支。DSH Remote 取 `upstream/main@f5326bbc`（0.6.9）；DSH Go 取 `origin/main@f1008e2c2`（1.6.1+1）。本文不使用本地 `feat/iam-multi-account` 的领先提交，也不使用本地落后 483 个提交的 dsh-Go `main`。

## 结论速览

- **DSH Go 是“把 Harness 装进手机”的厚客户端**：手机里可以安装并运行一套 DSH 引擎，Flutter 只是它的界面；没有电脑也能对话、跑工具、开终端、操作手机。
- **DSH Remote 是“把 Harness 留在电脑/服务器”的薄客户端**：Host 端插件运行真正的 Harness，手机只负责加密连接、会话界面和审批；手机会话数据不落地。
- **两者并不是互斥关系**：DSH Go 的 `packages/dsh_remote` 就是上游 Remote 协议的 Dart 客户端实现，DSH Go 可以连接 DSH Remote 的 Host。区别在于 DSH Go 多了一条“本机引擎”的主路径；它的 Remote 主机模式依赖 DSH Remote 的 Host 插件 + Server，SSH/本机模式则不依赖。
- **DSH Remote 的 iOS 与 Android 不是两套业务代码**：全部界面、连接、状态和后端投影都在 `packages/app-core`，两端只是薄原生壳。真正差异集中在后台连接、通知/实时活动、文件与输入、签名分发。
- **一句话选型**：要“手机独立干活”选 DSH Go；要“远程使用已有工作站、多个 Agent 后端、团队协作”选 DSH Remote。iOS 强在 Apple 生态表面与分发，Android 强在后台持续连接、文件系统和侧载。

## 1. 对比基线

| 项 | DSH Go | DSH Remote |
| --- | --- | --- |
| 仓库 | `ccch1mneyyy/dsh-Go` | `liguobao/ds-harness-remote`（本文的 `dsh-remote-upstream`） |
| 基线提交 | `f1008e2c2`，2026-12-02 12:42 | `f5326bbc`，2026-12-02 10:18 |
| 版本 | 1.6.1+1 | 0.6.9 |
| 移动端技术栈 | Flutter 3.47 + Dart 3.13 + Riverpod 3；Android Kotlin、iOS Swift、鸿蒙 ArkTS | React Native 0.86 + React 19 + Expo SDK 57 + TypeScript；`packages/app-core` 共享 |
| 最小系统 | Android 8 / iOS 15 | Android 8（minSdk 26）/ iOS 16.4 |
| 分发 | Android APK 侧载；iOS 自签名开发中 | Android APK；iOS TestFlight |
| 许可证 | AGPL-3.0（`sdk/`、`examples/` 为 MIT） | MIT |

需要先澄清一个容易误解的点：**DSH Go 的名字里虽然有 Go，但它不是 Go 语言实现**，而是一个 Flutter/Dart 移动应用；“Go”是产品名。

## 2. 三个对象的关系

```text
DSH Go
  = Flutter 界面 + Dart 客户端 + 手机内置 Harness 引擎 + 原生能力
  = 本机模式（主路径）+ 远程模式（可选）

DSH Remote
  = Host 插件（电脑/服务器上的 Harness）+ Server（账号/信令/Relay）+ 移动客户端
  = 手机只做“远程操作台”，没有本机引擎

DSH Remote 的 iOS / Android
  = packages/app-core（全部业务代码）
  + apps/ios（原生模块、WidgetKit、签名、入口）
  + apps/android（前台服务、原生模块、APK 打包）
```

## 3. DSH Go 的实现框架与原理

### 3.1 分层

```text
Flutter UI / Riverpod state
        │
        ▼
packages/dsh_client（纯 Dart，无 Flutter 依赖）
        │  DshCarrier 抽象
        ├── 本机：HTTP + WebSocket → 127.0.0.1:3080
        └── 远程：Noise IK + WebRTC/Relay 或 SSH → 远端 Host
        │
        ▼
DSH 引擎（官方 Harness + dsh-Go 补丁）
        │
        ├── /dsh-go/v1/* 原生插件桥
        ├── mcp__phone__* 手机操控工具
        └── 官方工具/文件/终端/审批
```

DSH Go 的核心设计是 **carrier 抽象**：`DshClient` 不关心连接是本机 HTTP 还是远端加密隧道，业务 API 完全一致。因此“本机对话”和“远程对话”共用同一套聊天、审批、模型、工作区代码。

### 3.2 本机引擎：手机里真的跑一套 DSH

- **Android**：通过 PRoot 运行 Ubuntu 24.04 用户态，在里面跑 Node 与 `dsh web --patch`，监听 `127.0.0.1:3080`；原生层负责安装、启动、停止、重置、分层升级和前台服务。`targetSdk = 28` 是刻意选择，用来避开 Android 10+ 对私有目录 `exec` 的限制，因此当前构建以 APK 侧载为目标，不是 Google Play 配置。
- **iOS**：不跑 PRoot，改为同进程 `NodeMobile 24.22.1 --jitless` + iOS 专用 `runtime.zip`；可选安装 iSH Linux guest 获得更完整的 Linux 环境。基础引擎首次安装约 160 MB，可选 Linux 另占空间。iOS 没有 APK 式自更新。
- **鸿蒙**：同一套 Dart，宿主换成 ArkTS，通过 `libnode` 在 App 进程内跑 Node，不使用 PRoot，也不能 exec 外部程序或读屏。

运行时的可复现性靠 **锁定 DSH 版本 + 补丁序列 + 双哈希校验**：`runtime/patches/series` 定序，`pins.json` 记录每个补丁前后的哈希，`runtime/out/<abi>` 产出带 manifest 的 rootfs 或分层包。Android 与 iOS 消费同一套上游组合，但各自做平台特化。

### 3.3 连接原理

**本机连接**：

```text
原生启动 dsh web → stdout 解析 token
Dart 用 token 换 cookie（绑定 host:port，30 天）
后续 HTTP/WS 带 cookie、不带 Origin
业务走 POST /api/<method> + WS /api/remote.mux
```

**远程连接**：

```text
RemoteAccount 登录 → 列 Host → 校验身份指纹并 pin
→ RelayTransport（Control WS）→ WebRtcTransport（LAN/P2P/TURN）或 Relay 数据面
→ Noise_IK_25519_ChaChaPoly_SHA256
→ RemoteRpcClient → RemoteTunnelCarrier（实现 DshCarrier）
→ 普通 DshClient
```

这条链路与 DSH Remote 的协议是同一套：Noise 握手、`$events` 世代、mux 流、断线重连、未知结果不重放。DSH Go 还额外支持 **SSH 主机**，不依赖 Remote 账号/Server，这是它相对 DSH Remote 的一条独立通路。

**远程模式对 DSH Remote 的依赖边界**：

| 模式 | 连接对象 | 依赖 | 是否需要 DSH Remote |
| --- | --- | --- | --- |
| 本机 | 手机内 `127.0.0.1:3080` 的 DSH 引擎 | 本机运行时 | 否 |
| SSH | 目标电脑/服务器上的 DSH | SSH 权限 + 目标机已装 DSH | 否 |
| Remote 主机 | DSH Remote 的 Host | Host 插件 + Server | 是 |

- **Remote 主机模式**：手机登录 DSH Remote 账号，经 Server 找到已安装 `ds-harness-remote` 插件并登录的 Host，再建立 Noise/WebRTC/Relay 连接。电脑端不装插件、插件未登录或 Server 不可用，这条路径就连不上。
- **DSH Go 是客户端，不是 Host**：`packages/dsh_remote` 是上游协议的 Dart 客户端实现，默认不承担 Host 插件或 Server 角色，因此不能反过来替代 DSH Remote 的 Host/Server。
- **能力受上游约束**：远程界面只能消费 Host 暴露的接口和 allowlist；Host 没声明的能力，DSH Go 不会凭空多出来。
- **SSH 与本机模式不依赖 DSH Remote**：SSH 只需要目标机可登录且已装 DSH；本机模式只需要手机内运行时。

### 3.4 原生能力、插件与手机操控

- **原生插件协议**：引擎侧 `dsh-go-bridge` 暴露 `/dsh-go/v1/*`，提供 contributions、views、invoke、stream、assets、插件配置、会话删除、伙伴状态等；App 只读渲染声明式界面。仓库另有插件 SDK、示例与市场。
- **手机操控**：引擎把手机能力包装成 MCP 工具（`mcp__phone__*`）。Android 通过无障碍、Shizuku/ADB 执行读屏、点按、输入；iOS 通过 CoreDevice 或独立签名的 XCTest PhoneRunner 执行。每个任务首次在前台授权，敏感操作交还用户。
- **本机特色能力**：DS Bot 原生团队页、桌宠/伙伴、分享卡与对话回放、网页模式、自更新（Android）、本地文件/终端/浏览器。远程模式下这些能力会打折；只连远程主机时不必安装本机运行环境。

### 3.5 关键取舍

DSH Go 选择 **local-first**，换来的是独立性，也接受了这些代价：

- Android 本机运行时约 1 GB 起步，首次安装和升级都重；
- iOS 后台会暂停引擎，长任务依赖系统 `BGContinuedProcessingTask`，且不保证持续；
- 本机运行不等于模型离线，模型请求仍走网络；
- 远程模式目前只支持图片附件、插件只能开关、DS Bot 与对话日志导出不可用；Remote 主机路径还依赖 DSH Remote 的 Host 插件 + Server；
- AGPL-3.0 对二次分发/闭源集成有 copyleft 约束。

## 4. DSH Remote 的实现框架与原理

### 4.1 拓扑

```text
Host（电脑/服务器）
  Harness / CodeX / ACP / DS-Bot
  ds-harness-remote 插件
        │
        │ HTTPS/WSS（REST + Control）
        ▼
Remote Server（账号、presence、signaling、TURN、Relay）
        ▲
        │ HTTPS/WSS
        │
移动 Client（iOS / Android）
  app-core：登录、Host 列表、Noise、Typert、CodeX、ACP、DS-Bot、文件/终端
```

Host 不监听公网端口；Host 与 Client 都主动连 Server。数据面优先 LAN → P2P → TURN → Relay，任何路径上都跑 Noise 密文。

### 4.2 协议与安全原理

三个平面分工明确：

1. **REST**：账号登录、设备注册、token 轮换、Host 列表、presence、identity key、短期 ICE/TURN 配置。
2. **Control WS**：`connect.request/incoming/accepted`、信令、Noise 握手转发；Server 可读这部分 JSON，但不解析 Noise payload。
3. **Secure Channel**：`Noise_IK_25519_ChaChaPoly_SHA256`，业务 RPC、事件、文件、审批、终端全部在密文里。

连接要同时通过两层授权：

- **账号 membership**：Server 只允许同一 owner 下有效 Host/Client 对；
- **本地 identity pinning**：双方固定对方公钥，已知 `deviceId` 换钥直接拒绝，不静默替换。

Host 解密后还有 **固定 allowlist**：只放行官方 Typert、`codex.app.*`、`agent.acp.*`、`plugin.route.call` 等明确端点；端到端加密回答“谁能读”，allowlist 回答“能调用什么”。

### 4.3 移动端：一套 app-core，两个薄壳

`packages/app-core` 承载全部界面、状态、连接与后端投影：

```text
src/screens/   登录、设备、会话、聊天、设置、文件、终端、Bot
src/services/  remote-runtime、secure-transport、codex、acp、bot、storage
src/state/     Zustand store + Harness mux / CodeX frame reducer
src/ui/        token、组件、响应式、动效
src/generated/ xterm、PDF、Mermaid、Intelligent UI 离线渲染器
```

连接由 `services/remote-runtime.ts` 持有，而不是某个页面；页面切换不会重建连接。两端共享 9 种语言、浅色/深色主题、平板/横屏响应式布局和同一套业务状态机。

`apps/ios` 与 `apps/android` 只做三件事：入口、`app.json` 原生配置、平台原生模块/扩展。

### 4.4 多后端与能力边界

- **Harness**：官方 Typert carrier，会话、Prompt、历史、模型、审批、文件、终端。
- **CodeX**：`codex.app.*` 独立数据面，Project/Thread authority 来自 Host，Client 只做内存投影。
- **ACP**：`agent.acp.*`，支持 Cursor、Antigravity、Pi、OpenCode、Claude、Hermes、Kimi；Host 校验 cwd/realpath，Client 不猜后端、不降级。
- **DS-Bot**：`plugin.route.call` 固定白名单，原生团队页/群聊/交互卡片，不执行模型 HTML/JS。
- **明确不做**：任意工具 RPC、通用文件系统写、把 Client 展示状态当授权。CodeX/ACP/DS-Bot 都只写 Client 内存，不写 Host 的 SessionStore/Workspace/日志。

### 4.5 关键取舍

DSH Remote 选择 **host-centric**，换来的是轻客户端和多后端，也接受了这些代价：

- 必须有可运行的 Host，通常还要有账号/Server；没有 Host 就没有会话；
- 手机不保存会话正文，离线只能保留草稿/收藏/阅读位置；
- iOS 后台没有长期 WebSocket 模式，Android 也受 Doze/OEM 冻结影响；
- 多后端仍是实验性能力，跨设备/审批/模型矩阵还有验收缺口；
- MIT 许可，二次开发与商业集成比 AGPL 宽松。

## 5. 三者能力矩阵

| 能力 | DSH Go | DSH Remote iOS | DSH Remote Android |
| --- | --- | --- | --- |
| 手机内置 Harness 引擎 | 有（Android PRoot / iOS NodeMobile / 鸿蒙 libnode） | 无 | 无 |
| 远程 Host | 有（Remote 协议 / SSH） | 有（Remote 协议） | 有（Remote 协议） |
| Noise IK + WebRTC/TURN/Relay | 有 | 有 | 有 |
| 身份指纹 pinning | 有 | 有 | 有 |
| CodeX 后端 | 未见独立接入 | 有 | 有 |
| ACP 多后端 | 未见独立接入 | 有 | 有 |
| DS-Bot | 本机有；远程不支持 | 有 | 有 |
| 本机文件/终端/浏览器 | 有（本机模式） | 无（走 Host） | 无（走 Host） |
| Host 文件/终端/PDF/Office 预览 | 部分 | 有（共享实现，平台细节不同） | 有（共享实现，平台细节不同） |
| 手机操控（读屏/点按） | 有（Android 无障碍/Shizuku；iOS CoreDevice/XCTest） | 无 | 无 |
| 原生插件协议/市场 | 有（本机模式） | 无 | 无 |
| 桌宠/伙伴/分享回放 | 有（本机模式） | 无 | 无 |
| 网页模式 | 本机 + 远程（插件 0.6.6+） | 有（`dsh-web-screen`） | 有 |
| 后台持续连接 | Android 前台服务 + iOS 有限后台 | 短时后台宽限 | 前台服务 + WakeLock + Headless JS |
| 锁屏/灵动岛/实时活动 | Android Live Activity / iOS 有限 | WidgetKit + ActivityKit | Android 16 Live Updates |
| 语言 | 中/英 | 9 种 | 9 种 |
| 自更新/分发 | Android APK 自更新；iOS 自签名 | TestFlight | APK / 应用内检查更新 |

## 6. DSH Remote 的 iOS 与 Android 差异

### 6.1 相同的部分

两端共用 `packages/app-core`，所以登录、Host 列表、会话、聊天、模型、审批、CodeX/ACP/DS-Bot 投影、文件/终端、主题、9 语言、平板布局都是同一套代码。测试也只跑 `app-core/tests` 一份，不在两端重复。

### 6.2 原生壳差异

| 维度 | iOS | Android |
| --- | --- | --- |
| 原生工程 | `apps/ios/ios` **已提交**，Xcode Cloud 直接从仓库构建 | `apps/android/android` 各机器本地生成，不入库 |
| 签名/分发 | Xcode Cloud 签名 → TestFlight | Gradle 构建 APK → 侧载 / GitHub Release |
| 后台连接 | `beginBackgroundTask` 短时宽限；**不声明** `UIBackgroundModes` | `RemoteForegroundService` + `PARTIAL_WAKE_LOCK` + Headless JS，连接期间持续持有 |
| 连接健康检查 | 回前台重连；无长驻前台服务 | 每 25s 加密 `harness.transport.describe`，5s 超时；断开后 1/3/8s 三次恢复 |
| 通知/实时表面 | WidgetKit 锁屏/灵动岛小组件 + ActivityKit Live Activity | 常驻连接通知 + Android 16 Live Updates；小米焦点/三星 Now Bar/ColorOS 流体云 |
| 原生加密 | CryptoKit `ChaChaPoly` | API 28+ JCE `ChaCha20/Poly1305`（Conscrypt） |
| 二进制 WebSocket | RN 默认路径 | `RemoteWebSocketBinary`，单帧 ≤65,535 字节，LAN 上传免 Base64 |
| 键盘/输入 | `KeyboardAvoidingView` + iOS 弹层 dismiss 时序 | `DshRemoteKeyboardInsets` 原生逐帧键盘高度 |
| 文件保存 | 系统分享/文件 App | MediaStore 写 Downloads（Android 10+）或 SAF（8–9） |
| 其他原生能力 | Scene 生命周期、隐私清单、Live Activity 扩展 | 下载模块、ProcessText、通知多语言资源、厂商 Live 场景 |
| 最低系统 | iOS 16.4 | Android 8（minSdk 26） |

### 6.3 后台连接：最关键的差异

iOS 只申请一个 **短时 `beginBackgroundTask`**，让 WebSocket 在切后台后多活一小段；这是刻意不声明 `UIBackgroundModes`，因为 iOS 不给 WebSocket 长期后台模式。因此 iOS 的长任务体验依赖“回到前台后恢复”，而不是“后台一直连着”。

Android 用前台服务 + 局部唤醒锁 + Headless JS 把 RPC 超时、流处理和传输回退计时器保活；通知显示连接/重连状态，最终失败才释放服务。即便如此，Doze 和厂商省电仍可能冻结进程、禁用 wake lock、销毁 TCP；README 明确说“通知存在或唤醒重连成功不能视为息屏持续联网”。

**这就是两端最大的体验差**：Android 更适合“锁屏后仍要跑完一轮/等审批”的场景；iOS 更适合“打开即用、离开即暂停”的场景。

### 6.4 通知与实时活动

- **iOS**：`HostAttentionWidget`（WidgetKit）+ `DshRemoteLiveActivity`（ActivityKit）展示待审批、待问答、运行中、未读完成；锁屏/灵动岛点击可深链到 Attention Inbox。当前是本地更新，APNs 远程更新/令牌注册仍在 TODO。
- **Android**：常驻连接通知 + Android 16 Live Updates；运行中显示计时，等待输入显示状态；小米焦点、三星 Now Bar、ColorOS 流体云走系统标准接口。完成/失败/待输入可另发通知。

### 6.5 文件、输入与分发

- **文件**：Android 有 MediaStore/SAF 保存、下载模块、ProcessText；iOS 走系统分享/文件 App，WebView 用 `incognito` 隔离。
- **输入**：Android 原生键盘 inset 更精确；iOS 依赖 `KeyboardAvoidingView`，并且 RN `Modal` 的 `onDismiss` 只在 iOS 触发，弹层后开 picker 必须等 dismiss。
- **构建**：iOS 原生工程提交入库是为了 Xcode Cloud；绝不能裸跑 `expo prebuild -p ios`，否则会删 `ci_scripts/`、重置 team/version。Android 原生目录本地生成，改原生代码必须重建 APK。
- **更新**：iOS 由 TestFlight 管理；Android 有应用内检查/下载更新入口，也支持脚本 `adb install -r` 覆盖安装保留数据。

### 6.6 各自的优势

**iOS 的优势**

- Apple 生态表面最完整：锁屏小组件、灵动岛、Live Activity、iPad 自适应。
- CryptoKit 原生 ChaChaPoly，Noise 大包加解密走系统实现。
- Xcode Cloud + TestFlight 的签名/分发链路清晰，仓库不存 Apple 凭据。
- 隐私清单、Scene 生命周期、Keychain 安全存储等平台合规能力有明确实现。
- 同一 `app-core` 下，业务功能与 Android 基本一致；文件保存、后台连接等平台表面不同。

**Android 的优势**

- 后台持续连接能力明显更强：前台服务 + WakeLock + Headless JS，适合长任务/等审批。
- 文件系统能力更实用：MediaStore/SAF 保存、下载模块、ProcessText、原生二进制 WebSocket。
- 原生键盘 inset、通知渠道、厂商 Live 更新适配更细。
- APK 侧载/脚本安装，不受 App Store 审核节奏约束；设备覆盖更广。
- 对 OEM 省电策略有明确的放行引导和验收路径。

## 7. 风险与验收缺口

| 对象 | 主要风险/缺口 |
| --- | --- |
| DSH Go | Android 运行时约 1 GB；iOS 后台会暂停引擎、无 APK 式更新；iOS 仍在开发/真机测试；远程模式附件仅图片、插件仅开关、无 DS Bot/日志导出；AGPL copyleft |
| DSH Remote 整体 | 依赖 Host + 账号/Server；无本机引擎；多后端仍属实验性；iOS 真机与跨设备回归未完成 |
| DSH Remote iOS | 后台仅短时宽限；Live Activity 的 APNs 令牌/后台更新待接入；长时后台不可依赖 |
| DSH Remote Android | Doze/OEM 可能冻结进程；1/5/15 分钟息屏与长期网络稳定性仍在 TODO |
| 协议互操作 | DSH Go 的 `dsh_remote` 兼容性记录基于 upstream `7e387df` + 插件 0.6.0；当前上游已是 0.6.9，新增能力需重新对 fixture/E2E |

## 8. 选型建议

| 你的目标 | 建议 |
| --- | --- |
| 没有电脑，希望手机上直接跑 Harness、文件、终端、手机操控 | DSH Go（Android 优先；iOS 需自签名并接受后台限制） |
| 已有工作站/服务器，想从手机继续同一套会话与工作区 | DSH Remote（iOS 或 Android） |
| 需要 CodeX / Claude / Cursor / AGY / OpenCode 等多后端 | DSH Remote |
| 需要锁屏/灵动岛/小组件提醒，且以 iPhone/iPad 为主 | DSH Remote iOS |
| 需要锁屏后长时间保持连接、保存文件到手机、侧载分发 | DSH Remote Android 或 DSH Go Android |
| 需要本地插件市场、桌宠、分享回放、手机自动化 | DSH Go |
| 需要 MIT 许可做二次开发/商业集成 | DSH Remote |
| 需要 AGPL 开源协作、接受 copyleft | DSH Go |

## 9. 证据索引

- DSH Go：`docs/architecture.md`、`README.md`、`app/ios/README.md`、`packages/dsh_remote/README.md`、`docs/guide/zh/03-engine-hosts.md`
- DSH Remote：`docs/protocol.md`、`docs/network.md`、`docs/end-to-end-encryption.md`、`docs/design/PRODUCT.md`、`docs/design/attention-inbox.md`
- DSH Remote iOS：`apps/ios/README.md`、`apps/ios/AGENTS.md`、`docs/ios-build-and-release.md`、`apps/ios/modules/remote-native/apple/*`
- DSH Remote Android：`apps/android/README.md`、`apps/android/AGENTS.md`、`apps/android/plugins/remote-foreground-service/*`、`apps/android/modules/remote-transport/*`
- 共享层：`packages/app-core/AGENTS.md`、`packages/app-core/src/services/remote-runtime.ts`、`packages/app-core/src/services/secure-transport.ts`、`packages/app-core/src/services/live-surface.ts`

## 附录 A：术语补充——ACP 是什么

**ACP 指 Agent Client Protocol**，是 Zed 社区推动的一套开放协议，用来让客户端（编辑器、IDE、远程客户端）以统一方式驱动外部 AI coding agent。它本身不是模型，也不是某个厂商的服务，而是“客户端 ↔ Agent”之间的一层标准。

```text
Client
  │ JSON-RPC 2.0 over stdio
  ▼
ACP Agent 进程
  ├─ initialize
  ├─ session/new / session/load
  ├─ session/prompt
  ├─ session/cancel
  ├─ session/update（流式回复、工具调用、思考）
  └─ session/request_permission（审批请求）
```

在 DSH Remote 里，ACP 是一条**独立数据面**，和 Harness 官方 Typert、Codex App Server 并列：

- Host 安装对应 CLI/adapter：Cursor 的 `agent acp`、OpenCode 的 `opencode acp`、Claude 的 `claude-agent-acp`、Hermes 的 `hermes acp`、Kimi 的 `kimi acp`、Pi 的 `pi-acp`、AGY 的 `agy acp`。
- Host 为每个会话拉起 ACP 进程，把 ACP 的 JSON-RPC 消息翻译成 `agent.acp.*`，经 Noise 加密隧道发给手机。
- 手机只做内存投影：工作区、会话、历史、流式消息、审批；认证、模型凭据、cwd 校验、权限和限额都留在 Host。

几个容易混淆的点：

- **ACP 不是 MCP**：ACP 管“客户端怎么驱动 Agent”，MCP 管“Agent 怎么调用工具/资源”。
- **ACP 不是 Codex App Server**：Codex 走自己的 `codex.app.*` 数据面，不走 ACP。
- **ACP 不是 Claude Code 专属**：Claude 是通过 `claude-agent-acp` 适配器接进来的；Cursor、OpenCode、Hermes、Kimi 等也都可以是 ACP 后端。
- **ACP 不是传输加密**：它跑在 Host 本地子进程的 stdio 上；跨设备的机密性由外层 Noise 隧道负责。

相关协议分层：

| 名称 | 管什么 | 在 DSH Remote 里的位置 |
| --- | --- | --- |
| ACP | 客户端如何驱动 Agent | `agent.acp.*` 后端的 stdio 协议 |
| Codex App Server | Codex 专属的客户端-Agent 协议 | `codex.app.*` 独立数据面 |
| Typert | Harness 官方业务 carrier | Harness 会话、Prompt、审批、事件 |
| MCP | Agent 如何调用工具/资源 | 工具层，不属于 Remote 客户端-Agent 数据面 |
| Noise IK | 传输机密性与身份认证 | 所有 Remote 业务密文的外层通道 |

它最大的价值是**解耦**：加一个新 Agent 后端，只需要一个 ACP adapter，不用给 DSH Remote 的 iOS/Android 客户端再写一套专属协议；同时认证、cwd、审批和限额仍然留在 Host。

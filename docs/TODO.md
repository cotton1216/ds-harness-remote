# 待办与已知限制

只保留未完成的工作。已交付功能写入 [CHANGELOG](CHANGELOG.md)，当前支持范围见[版本兼容](compatibility.zh.md)。源码、自动测试和目标平台实测分别判断；一个基础流程通过不能代表全部场景通过。

## 协议与安全

- [ ] 逐项对齐 `packages/protocol`、[线协议](protocol.md)与消费端的字段必需性、未知字段、版本、限额和错误；补齐 Typert / CodeX / ACP tunnel 的 golden vectors。
- [ ] 明确 handshake step、heartbeat 数值与标识符范围，清理 §22 的 connection ping 歧义；同步共享 fixtures。
- [ ] 完成 Noise 独立安全审查，定义长期连接 rekey 与最大生命周期，核对断线密钥清理。
- [ ] 将 Plugin 身份私钥与 refresh token 接入系统 Keychain / Secret Service。
- [ ] 复查构建链依赖安全公告并做兼容升级；使用当次 audit 结果，不沿用旧漏洞数量。Plugin bundle 不包含某个构建依赖不表示该依赖无风险。

协议变更必须同步文档、schema 和实际消费端。共享场景使用 `fixtures/protocol/v1` 与 `fixtures/crypto/v1`；Android 原生 conformance 必须在目标 runtime 执行，不能用 Node 测试替代。

## Host、安装与兼容

- [x] Android 客户端接入 IAM OIDC（PKCE S256）、`ruyiapp://auth/ruyiapk/callback` 深链、`io.github.liguobao.dshremote.iamsso` 新包名并行安装；typecheck、559 条测试、签名 APK 构建与真机安装通过。
- [x] 真机点「使用如意账号登录」可调起 Chrome 到 IAM 授权端点（参数与回调正确）。
- [x] IAM `dsh-remote-mobile` 的 `redirect_uri` 追加 `ruyiapp://auth/ruyiapk/callback`（2026-12-01 已实施，原 7 条保留，authorize 由 400 变 302；备份 `/root/iam-backup/…20261201.json`）。
- [x] 中继升级到 `dsh-relay-multi:0.9.3-iam` 并配置 `DSH_IAM_OIDC_REDIRECT_URIS`，`/healthz` 200、`ruyiapp` 与 `dshgo` 探针均 401（已进入换票），真机可进 SSO 登录页。
- [x] 两项白名单到位后完成真机端到端：账号登录 → 深链回跳 → 设备注册，最终截图见 `images/android-iam-sso/06-after-login.png`、`07-devices-refresh.png`。
- [x] iOS 客户端接入 IAM OIDC：`ruyiappios://auth/ruyiapk/callback`、`io.github.liguobao.dshremote.iamsso` 并存 bundle id、`keychain-access-groups` entitlement；app-core 平台化与 1017 条测试、`ios check`、模拟器构建启动通过。
- [x] IAM 与中继白名单各追加 `ruyiappios` 回调（2026-12-01，原值保留；authorize 302、中继三探针 401）。
- [ ] iOS 真机端到端补验：账号登录 → `ruyiappios` 深链回跳 → 设备注册（当前真机未连接，模拟器无 GUI 无法脚本点击）。
- [ ] Xcode Cloud 为新 bundle id 建立 App Store Connect 记录与 workflow。
- [ ] iOS 与原 App 共用 `dshremote` scheme，QQ/知乎扫码回调并存时可能争用，评估是否拆分专属 scheme。
- [ ] Android 端补「设备授权码（配对码）」登录入口，以连接只用配对码的如意客户端 Host。
- [ ] 离线草稿（#7 / 上游 #409）：断网编辑、后台/杀进程恢复、重连后手动发送一次及离线发送无副作用；Bot 草稿不落盘的差异保留在使用说明。
- [ ] 大字体、TalkBack、IME/硬件键盘、短窗口、平板/分屏的连续导航和 Sheet 动效；覆盖 reduced motion。
- [ ] Mermaid（#255）的流式源码、长会话回收、性能/内存、横屏和离线抓包；可移植渲染产物与 #186 契约另行设计。
- [ ] Intelligent UI 的 native confirmation → Prompt → Patch、重连与恶意 WebView 消息拒绝。
- [ ] 长历史流量/内存、翻页、完整/精简切换、运行中审批及多 Client 并行观察。评估 Harness 惰性详情句柄与裁剪提示；需要协议、连接缓存和 allowlist 配套。
- [ ] 图片附件、Markdown 工作区图片、大图取消/重连与 PNG 发送错误专项回归。
- [ ] PDF/Office 大文件、字体/转换超时、分页缩放、内存与取消；PDF 文本选择和 TalkBack。
- [ ] 自动化任务的修改/删除/历史分页、跨 Client 刷新；新会话防抖与文件选择器的目标平台回归。
- [ ] 修复 Metro 对 `@noble/hashes/crypto.js` 的 package exports fallback 警告。
- [ ] iOS 原生真机与跨设备回归；Expo export 或 Android APK 不作为 iOS 验收。
- [ ] iOS Live Activity 接入完整 Server 的 APNs token 轮换、注销与后台推送，完成签名真机投递验收。见[Attention Inbox 设计](design/attention-inbox.md)。

## DS-Bot

- [ ] 删除、换段、卡片提交、旁问完成/取消、达到接力上限后继续、主机切换及旧 Host 拒绝。
- [ ] 图表/滑块、真实问答/审批、电脑控制和管理操作的手机矩阵；固定转发白名单不表示 Android UI 全部覆盖。
- [ ] 各语言遗漏、大屏与无障碍专项检查。

## CodeX 与 ACP

- [ ] CodeX 重连历史失败、busy/超时重试、原生跨工作区导航与关闭/迟到 open 交错；远程 project/create、新增后选择与空目录首项目。
- [ ] 按后端核对 catalog、session/load、历史分页、stream 重建与 claim，验证跨设备继续聊和长工具轮次。
- [ ] Cursor / Claude / OpenCode / AGY 的模型选择与确认在 Android、Windows 和跨设备环境回归。
- [ ] Pi / Claude / Hermes 的原生手机与跨设备恢复、工具审批和中断；本机兼容模型烟测不等于完整产品覆盖。
- [ ] OpenCode 原生归档的跨平台/跨设备流程；恢复/已归档列表及其他 ACP 后端原生归档尚未实现，不能用 session/delete 代替。
- [ ] 独立 Remote Web 同步 ACP 投影与后端接入，在其所属仓库完成部署和回归。

## 工具与自部署

- [ ] CodeX / ACP Files/Terminal 的跨设备回归；Windows/Linux PTY、shell、resize、job control、长输出与两小时 idle 回收，区分 pipe fallback。
- [ ] Desktop 开发预览的 localhost 导航入口、复杂 HMR、Cookie/CSP 与浏览器兼容性；Android / Remote Web 需独立入口方案。
- [ ] 自部署 Server 的真实 coturn、多种 NAT/UDP 限制、Relay fallback、容器重启后凭据持久化与反向代理长连接。
- [ ] DSH-Go 按[手机接入要求](device-pairing-v1.md#手机客户端接入)实现 Dart proof vectors、扫码、凭据与 Android E2E。模拟 Node 手机不能代替真机；本地 UI 不证明抵抗 OS 自动化的真人在场。
- [ ] 继续拆分 Plugin 工作区选择/OAuth 与 Android composer，先明确取消和状态归属。

完整多账号 Server、Remote Web 与 Admin runtime 不在本仓库实现。安全测试优先覆盖协议、身份、授权、隔离、事件与恢复；普通文案和辅助说明不新增镜像实现的测试。

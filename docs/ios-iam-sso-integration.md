# iOS 客户端接入企业 IAM 单点登录（OIDC）

本记录说明 DSH Remote iOS 客户端如何与 Android 一样接入 **IAM OIDC + PKCE**，以及独立
bundle id / 独立 scheme、构建与验证结果。协议层细节见 `docs/iam-oidc-integration.md`，
Android 侧落地差异见 `docs/android-iam-sso-integration.md`。

## 1. 结论先行

| 项 | 结果 |
|---|---|
| 登录方式 | IAM OIDC 授权码 + PKCE（S256），系统浏览器授权，中继服务端换票 |
| client_id | `dsh-remote-mobile`（沿用现网配置） |
| 回调 | `ruyiappios://auth/ruyiapk/callback`（iOS 独立 scheme，不抢 Android 的 `ruyiapp`） |
| bundle id | `io.github.liguobao.dshremote.iamsso`（与原 iOS App 并存安装） |
| App 名 / 版本 | `DSH Remote IAM` / 0.6.9（buildNumber 77） |
| 签名 | `DEVELOPMENT_TEAM=857C9KMARL`，与仓库既有 iOS 工程一致 |
| 线上变更 | IAM 白名单与中继白名单各追加一条 `ruyiappios` 回调，原值全部保留 |

## 2. 为什么 iOS 不复用 Android 的 `ruyiapp`

iOS 上同一个自定义 scheme 被两个 App 注册时行为不可控，而 IAM 版要与原始 iOS App
并存分发，所以：

- bundle id 独立为 `io.github.liguobao.dshremote.iamsso`，可与 `io.github.liguobao.dshremote` 并存；
- 回调 scheme 独立为 `ruyiappios`，`ruyiapp`（Android）不变；
- `dshremote` scheme 仍与原 App 共用（QQ / 知乎扫码登录的既有回调），两个 App 同时安装时
  该回调仍可能争用，属已知限制。

授权页沿用「系统浏览器 + 深链回调」，未引入 `ASWebAuthenticationSession` 或
`expo-web-browser`，登录逻辑与 Android 共用同一套 `app-core` 代码。

## 3. 代码改动（`packages/app-core`）

- `services/login/iam-flow.ts`
  - 新增 `IAM_REDIRECT_URI_IOS = 'ruyiappios://auth/ruyiapk/callback'`；
  - 新增 `IAM_CALLBACK_SCHEMES = ['ruyiapp:', 'ruyiappios:']` 与 `iamRedirectUriFor(platform)`；
  - `createIamAttempt` 增加可选 `redirectUri`；`parseIamCallback` 按 scheme 白名单校验；
  - 新增 `isIamCallbackUrl` 供根组件统一判断。
- `services/login/iam-channel.ts`：`prepare(context, redirectUri)`，换票使用
  `pending.attempt.redirectUri`，保证发出去的回调与换票参数一致。
- `state/account-actions.ts`、`state/store-state.ts`：`startIamLogin(input, redirectUri?)` 透传。
- `screens/setup-screens.tsx`：登录按钮改为 `startIamLogin(serverUrl, iamRedirectUriFor(Platform.OS))`。
- `App.tsx`：IAM 深链 effect 改用 `isIamCallbackUrl`。
- `tests/iam-login.test.ts`：新增 iOS 场景（回调常量、authorize URL、`ruyiappios` 解析、
  `isIamCallbackUrl` 正反例），7 条通过。

## 4. iOS 壳配置（`apps/ios`）

- `app.json`：`name: "DSH Remote IAM"`、`scheme: ["dshremote","ruyiappios"]`、
  `ios.bundleIdentifier: "io.github.liguobao.dshremote.iamsso"`。
- 按 `apps/ios/AGENTS.md` 用 `APPLE_TEAM_ID=857C9KMARL pnpm --dir apps/ios run generate:ios`
  重新生成，再手工核对 `git diff apps/ios/ios`：
  - `Info.plist` 的 `CFBundleURLTypes` 现为 `dshremote`、`ruyiappios`、bundle id 三项；
  - `PRODUCT_BUNDLE_IDENTIFIER` 已带 `.iamsso`（含锁屏扩展 target）；
  - 把被 prebuild 改名的 `PRODUCT_NAME`（两处）与 `Podfile.properties.json` 的 `mainTarget`
    恢复为 `DSHRemote`，避免工程符号错位。
- `DSHRemote/DSHRemote.entitlements` 增加 `keychain-access-groups =
  $(AppIdentifierPrefix)$(CFBundleIdentifier)`。原因见 6.1：`expo-secure-store` 需要
  keychain entitlement 才能读写，模拟器上缺这条会直接启动失败。
- `ios/Pods`、`ios/build`、`.xcode.env.local` 不提交（`.gitignore` 已覆盖）。

## 5. 线上变更（均为追加）

- IAM：`iam_oidc_clients` 中 `dsh-remote-mobile` 的 `redirect_uris` 由 7 条变 8 条，新增
  `ruyiappios://auth/ruyiapk/callback`；备份
  `/root/iam-backup/dsh-remote-mobile-redirect-uris-20261201-ios.json`；用新回调请求
  authorize 返回 **302**（不再报 `redirect_uri is not registered`）。
- 中继：`/root/dsh-relay-multi/iam-oidc.env` 的 `DSH_IAM_OIDC_REDIRECT_URIS` 由
  `ruyiapp://auth/ruyiapk/callback` 追加为两条（脚本 `/root/reload-iam-uris-ios.sh`，
  env 备份 `iam-oidc.env.bak-20261201-ios`），重建容器后 healthy，三个回调探针
  （`ruyiapp` / `ruyiappios` / `dshgo`）均返回 401 `AUTH_INVALID`，说明已进入换票流程、
  未被白名单拒绝。旧容器保留为 `dsh-relay-multi-pre-ios-android`（已停止，可回滚）。

## 6. 构建

### 6.1 模拟器与 keychain entitlement

`xcodebuild ... CODE_SIGNING_ALLOWED=NO` 产出的模拟器包没有签名，`expo-secure-store`
首次启动即报 `KeyChainException: 没有所需的授权 (-34018)`。仅用 `CODE_SIGN_IDENTITY="-"`、
`CODE_SIGNING_REQUIRED=YES` 也不够，因为工程 entitlements 原本是空 `<dict/>`，签名产物
`entitlements` 仍为空。

处理办法：在 `DSHRemote.entitlements` 声明
`keychain-access-groups = $(AppIdentifierPrefix)$(CFBundleIdentifier)`。构建后
`DSHRemote.app-Simulated.xcent` 会展开为 `857C9KMARL.io.github.liguobao.dshremote.iamsso`，
与默认 access group 一致，模拟器与真机都成立。之后 `simctl launch` 正常进入登录页。

注意：不要用 `codesign --force --deep` 手工补 entitlements，实测会让 App 无法启动
（`Simulator device failed to launch ... No such process`），必须走 xcodebuild 正常签名。

### 6.2 本地命令

```bash
# 依赖下载慢时先走本机代理（git 已配置 127.0.0.1:7890）
export https_proxy=http://127.0.0.1:7890 http_proxy=http://127.0.0.1:7890
PATH=/opt/homebrew/bin:$PATH pod install   # apps/ios/ios 下

xcodebuild -workspace DSHRemote.xcworkspace -scheme DSHRemote -configuration Debug \
  -destination 'platform=iOS Simulator,name=iPhone 18 Pro' -derivedDataPath build \
  CODE_SIGN_IDENTITY="-" CODE_SIGNING_REQUIRED=YES CODE_SIGNING_ALLOWED=YES build

xcrun simctl install booted build/Build/Products/Debug-iphonesimulator/DSHRemote.app
xcrun simctl launch booted io.github.liguobao.dshremote.iamsso   # Debug 构建需先 pnpm --dir apps/ios start
```

`pod install` 后 `Podfile.lock` 里 `ExpoModulesCore` / `hermes-engine` 的 checksum 会因本机
缓存与提交基线不同而变化，与本次功能无关，已恢复不提交。

## 7. 验证结果

| 项 | 结果 |
|---|---|
| app-core 类型检查 / 全量测试 | `tsc --noEmit` 通过；117 文件 / 1017 条通过（新增 iOS 场景 1 条） |
| `pnpm --filter @dsh-remote/ios check` | 通过（含 workspace data-plane 校验） |
| iOS 构建 | `BUILD SUCCEEDED`；产物 bundle id `io.github.liguobao.dshremote.iamsso`，URL schemes 为 `dshremote`、`ruyiappios`、bundle id |
| 模拟器启动 | 启动成功，登录页显示「使用如意账号登录」与账号密码入口（截图 1） |
| scheme 注册 | 打开 `ruyiappios://auth/ruyiapk/callback?...` 时系统弹「在“DSH Remote IAM”中打开?」，确认指向本 App 而非原 App（截图 3） |
| IAM 授权页 | 模拟器 Safari 打开 `authorize`（`redirect_uri=ruyiappios://...`）被 IAM 302 重定向并唤起本 App（截图 2） |
| 未验证 | 模拟器内实点「使用如意账号登录」完成整条登录（该环境无 Simulator GUI，`simctl` 无法发送点击）；真机端到端（`江MAX 的 iPhone` 当时未连接） |

截图：

![登录页](images/ios-iam-sso/01-login-screen.png)

![IAM 授权跳转](images/ios-iam-sso/02-iam-authorize-safari.png)

![scheme 归属确认](images/ios-iam-sso/03-scheme-confirm.png)

## 8. 已知限制与后续

- 模拟器上从外部打开 `ruyiappios://` 会弹系统确认框；真机上从 Safari 跳回自定义 scheme
  的确认行为尚未在真机验证，第一次登录建议人工确认是否被系统二次询问。
- `dshremote` scheme 与原 App 共用，两端并存时 QQ / 知乎扫码回调仍可能落错 App。
- 新 bundle id 需要新的 App Store Connect 记录与 provisioning profile；Xcode Cloud 现有
  工作流仍指向原 bundle id，发布前需新建/调整 workflow。
- 真机端到端（账号登录 → 深链回跳 → 设备注册）待设备接入后补验。

## 9. 回滚

- 代码：`git revert` 本次 iOS 提交即可；`app-core` 常量与参数均为向后兼容的新增。
- IAM：从 `dsh-remote-mobile` 的 `redirect_uris` 移除 `ruyiappios://auth/ruyiapk/callback`
  （备份文件可直接比对）。
- 中继：把 `DSH_IAM_OIDC_REDIRECT_URIS` 还原为 `ruyiapp://auth/ruyiapk/callback`
  （env 备份 `iam-oidc.env.bak-20261201-ios`），并 `docker start dsh-relay-multi-pre-ios-android`。

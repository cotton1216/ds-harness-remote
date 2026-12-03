# Android 客户端接入企业 IAM 单点登录（OIDC）

本记录说明 DSH Remote Android 客户端如何参考 Mika 的如意账号登录，改为走 **IAM OIDC + PKCE**，
以及签名、打包、真机安装与验证过程。协议层细节仍以 `docs/iam-oidc-integration.md` 为准，
本文只记录 Android 侧实际落地的差异；iOS 侧对照见 `docs/ios-iam-sso-integration.md`。

## 1. 结论先行

| 项 | 结果 |
|---|---|
| 登录方式 | IAM OIDC 授权码 + PKCE（S256），中继服务端换票，手机端只拿一次性 `code` |
| client_id | `dsh-remote-mobile`（现网 `GET /api/v1/auth/config` 下发） |
| 回调 | `ruyiapp://auth/ruyiapk/callback`（新 scheme，与 `dshgo://auth/callback` 并存） |
| 包名 | `io.github.liguobao.dshremote.iamsso`（新包名并行安装，原 `io.github.liguobao.dshremote` 不受影响） |
| App 名 / versionCode | `DSH Remote IAM` / 77 |
| 签名 | Mika 同一套 `yuan-release.jks`（alias `yuan`，密码沿用 Mika 的 `release-signing.properties`，不落文档） |

Mika 原实现走的是 AI-Server `desktop/authorize` + 中继 `aiserver/exchange`。本轮实测现网中继
**没有** `aiserver` 段（`POST /api/v1/auth/aiserver/exchange` 返回 404 `METHOD_NOT_FOUND`），
而 `POST /api/v1/auth/iam/oidc` 已注册（无参请求返回 401 `AUTH_INVALID` 而不是 404），
因此确定走 OIDC，而不是照抄 Mika 的桌面授权。

## 2. 登录链路

```
App  ──GET /api/v1/auth/config──────────▶ 中继  {password, oidc:{clientId, authorizeEndpoint, scope}}
App  ──打开系统浏览器──────────────────▶ IAM /api/oidc/authorize?response_type=code&...
                                               &redirect_uri=ruyiapp://auth/ruyiapk/callback
                                               &code_challenge_method=S256 ...
IAM  ──登录页（账号密码）──────────────▶ 用户手动输入
IAM  ──302 ruyiapp://auth/ruyiapk/callback?code=…&state=…──▶ App（深链唤回）
App  ──POST /api/v1/auth/iam/oidc──────▶ 中继  {code, codeVerifier, redirectUri, nonce}
中继 ──client_secret_basic 换 id_token──▶ IAM（服务端完成，手机端不接触 secret）
中继 ──返回账号会话 token──────────────▶ App
App  ──registerDevice(accountToken)────▶ 中继  设备注册 → 之后复用现有 Remote 加密通道
```

要点：

- `code_verifier` / `state` / `nonce` 每次登录重新生成，只存在进程内存；App 在登录途中被杀即作废。
- 回调域名可以是自定义 scheme，但必须与 IAM 白名单、中继换票白名单**逐字一致**。
- `client_secret` 只在服务端环境变量里，手机端代码与文档都不出现。

## 3. 现网探测矩阵（决定方案的关键证据）

| 探测 | 结果 | 含义 |
|---|---|---|
| `GET https://ai-relay.thchengtay.com/api/v1/auth/config` | `{"password":true,"oidc":{...clientId:"dsh-remote-mobile","redirectUri":"https://ai-relay.thchengtay.com/app/callback",...}}` | OIDC 已启用，无 `aiser` 段 |
| `POST /api/v1/auth/aiserver/exchange` | 404 `METHOD_NOT_FOUND` | 中继未配置 aiserver，Mika 那条路走不通 |
| `POST /api/v1/auth/iam/oidc` | 401 `AUTH_INVALID` | 路由已注册，可换票 |
| IAM authorize + `dshgo://auth/callback` | 200，跳 SSO 登录页 | 旧回调已登记 |
| IAM authorize + `ruyiapp://auth/ruyiapk/callback` | 初次 400；登记后 302 | 新回调需在 IAM 白名单登记（已完成） |
| 中继对 `ruyiapp://…` 换票 | 初次 400 `INVALID_MESSAGE`；升级后 401 `AUTH_INVALID` | 换票白名单需随镜像升级（已完成） |

因此代码可以先合、包可以先装，但真机登录要成功，必须先把下面两条外部前置做完。两条均已于
2026-12-01 在现网完成，见 §4 的实施记录。

## 4. 外部前置（已实施）

2026-12-01 按「先 IAM 白名单、再中继镜像、最后真机登录」的顺序在现网完成，两项都是**增加**，
未替换任何现有客户端配置：

1. **IAM 白名单（已完成）**。`iam_oidc_clients` 中 `dsh-remote-mobile` 的 `redirect_uris` 追加
   `ruyiapp://auth/ruyiapk/callback`，原 7 条（`dshgo://auth/callback`、`ruyiai://auth/callback`、
   Web 回调等）全部保留。备份在服务器 `/root/iam-backup/dsh-remote-mobile-redirect-uris-20261201.json`。
   验证：authorize 带新回调由 400 变为 **302**（跳 SSO 登录页）。
2. **中继镜像升级（已完成）**。服务器用本分支源码构建 `dsh-relay-multi:0.9.3-iam`，
   环境文件 `/root/dsh-relay-multi/iam-oidc.env`（600，四键）新增
   `DSH_IAM_OIDC_REDIRECT_URIS=ruyiapp://auth/ruyiapk/callback`，切换脚本
   `/root/dsh-relay-multi/switch-to-iam-android.sh`（支持 `check|switch|rollback`，失败自动回滚）。
   `server.ts` 的白名单是「默认 `dshgo` + 配置项合并」，旧回调不受影响。
   验证：`/healthz` 200；`POST /api/v1/auth/iam/oidc` 用 `ruyiapp` 与 `dshgo` 两个回调各打一次
   假 code，均返回 401 `AUTH_INVALID`（已进入 IAM 换票，白名单不再拦截）。

未完成上述两项时，点「使用如意账号登录」会在 IAM 授权页收到 400（或换票 400），
表现为登录中断，而不是 App 崩溃。

## 5. 代码改动

### 客户端（`apps/android`）

| 文件 | 改动 |
|---|---|
| `src/types.ts` | `LoginMethod` 增加 `iam`；新增 `PendingLoginMethod`（排除 `password`） |
| `src/services/api.ts` | 新增 `authConfig()`（读 `/api/v1/auth/config`，404 视为未启用）与 `exchangeIamOidc()`（`POST /api/v1/auth/iam/oidc`） |
| `src/services/login/iam-flow.ts`（新） | PKCE 生成、授权 URL 拼装、回调解析；常量 `IAM_REDIRECT_URI` |
| `src/services/login/iam-expo-crypto.ts`（新） | expo-crypto 的 CSPRNG + SHA-256 实现，由通道在首次使用时动态加载 |
| `src/services/login/iam-channel.ts`（新） | `prepare` 取配置并跳浏览器；`complete` 校验 state 后换票并 `registerDevice` |
| `src/services/login/index.ts` | 导出 IAM 通道与流程函数 |
| `src/state/store-state.ts` | 登录方式目录增加 `iam?: IamOidcLoginConfig`；接口增加 `startIamLogin` / `completeIamLogin` |
| `src/state/account-actions.ts` | 实现两个 action；`listLoginProviders` 附带 IAM 配置；`completeOAuth` 对 `iam` 做守卫 |
| `App.tsx` | 新增 `ruyiapp://auth/ruyiapk/callback` 深链处理 |
| `src/screens/setup-screens.tsx` | 登录页新增「使用如意账号登录」按钮与提示、`loginMethodLabel('iam')` |
| `src/locales/*.ts`（7 种） | `setup.iam` / `setup.iamHint` 与 4 条 `IAM_*` 错误文案 |
| `app.json` | `scheme: ["dshremote","ruyiapp"]`、包名 `…iamsso`、`versionCode 77`、名称 `DSH Remote IAM` |

### 中继（`apps/server`）

| 文件 | 改动 |
|---|---|
| `src/main.ts` | 解析 `DSH_IAM_OIDC_REDIRECT_URIS`（逗号分隔，校验自定义 scheme 形式），传入 `createRemoteServer` |
| `src/server.ts` | 换票白名单由「默认 `dshgo://auth/callback`」改为「默认 + 配置项合并」 |

### 验证

- Android `pnpm run check`（renderers + workspace 校验 + `tsc --noEmit`）通过。
- Android `vitest run` 62 个测试文件 / 559 条用例全部通过，其中 `tests/iam-login.test.ts`
  6 条覆盖 PKCE 派生、授权 URL 参数、回调解析、未配置、换票 + 设备注册，以及 state 不匹配 /
  拒绝授权 / 丢失尝试。
- `@dsh-remote/server check` 与 8 个测试文件 / 147 条用例通过。

> 踩坑记录：`expo-crypto` 若被 `services/login/index.ts` 静态导出，Vite 会在加载
> `../src/services/login` 的测试里解析原生模块源码并抛 `Expected 'from', got 'typeOf'`，
> 导致 QR 登录与 session 相关测试整文件失败。现改为在 `IamLoginChannel` 首次使用时
> `await import('./iam-expo-crypto')`，测试可注入替身，业务打包不受影响。

## 6. 签名与打包

1. 生成原生工程：

   ```bash
   cd apps/android
   npx expo prebuild --platform android --no-install
   ```

2. 写入 SDK 路径：`android/local.properties` → `sdk.dir=/Users/binny/Library/Android/sdk`。

3. 在 `android/app/build.gradle` 的 `signingConfigs` 增加 `release`，指向 Mika 的 keystore：

   ```gradle
   release {
       storeFile file('/Users/binny/keys/yuan-release.jks')
       storePassword '…'   // 与 Mika app-main/release-signing.properties 一致
       keyAlias 'yuan'
       keyPassword '…'
   }
   ```

   并把 `buildTypes.release.signingConfig` 从 `debug` 改为 `release`。
   `android/` 目录不入库，密钥路径与密码只存在于本机构建产物中。

4. 构建：

   ```bash
   cd android
   JAVA_HOME=<JDK 21> ./gradlew assembleRelease
   ```

   产物：`android/app/build/outputs/apk/release/app-release.apk`。

5. 安装（新包名，可与原 DSH Remote 并存）：

   ```bash
   adb -s 33325df install -r android/app/build/outputs/apk/release/app-release.apk
   ```

## 7. 真机验证

设备：小米 miro（`24122RKC7C`，adb 序列号 `33325df`），与原 `DSH Remote` 并行安装。

| 检查项 | 结果 |
|---|---|
| APK 安装 | `Success`，`versionCode=77`、`versionName=0.6.9` |
| APK 签名 | `CN=Yuan AI`，SHA-256 `5c448ff7…bbdd0d`，与 Mika 的 `yuan-release.jks` 一致 |
| 桌面图标 | 「DSH Remote」与「DSH Remote IAM」并存 |
| 登录页 | 顶部出现「使用如意账号登录」，提示「将打开系统浏览器完成企业账号授权，完成后自动返回」 |
| 点击登录（前置完成前） | 正常调起系统 Chrome，URL 为 IAM `/api/oidc/authorize`，参数含 `client_id=dsh-remote-mobile`、`redirect_uri=ruyiapp://auth/ruyiapk/callback`、`code_challenge_method=S256` |
| IAM 响应（前置完成前） | `{"error":"invalid_request","error_description":"redirect_uri is not registered"}` |
| 白名单 + 中继升级后 | 同一按钮直接进入 IAM SSO 登录页（`/iam/sso/login?redirect…`），不再 400 |
| 账号密码登录 | 用户在手机端自行输入企业账号密码，登录成功（助手未代输密码） |
| 深链回调落回 | `ruyiapp://auth/ruyiapk/callback` 回到 App，进入「切换主机」列表；中继记录新设备 `4df82705`（`24122RKC7C · DSH Remote`）注册到账号 `7e568b43` |

截图：

- 登录页出现 IAM 入口：`images/android-iam-sso/02-iam-button.png`
  这是默认服务器（`https://ai-relay.thchengtay.com`）下发 OIDC 配置后才渲染的按钮；
  换回没有 OIDC 的服务器时按钮自动隐藏，见 `images/android-iam-sso/01-launch.png`。
- IAM 拒绝未登记回调：`images/android-iam-sso/03-redirect-not-registered.png`。
- 白名单打通后的登录页：`images/android-iam-sso/04-login-ready.png`。
- 点击入口进入 SSO：`images/android-iam-sso/05-iam-authorize.png`。
- 登录成功后进入「切换主机」列表：`images/android-iam-sso/06-after-login.png`。
- 刷新后的设备列表：`images/android-iam-sso/07-devices-refresh.png`。

结论：**端到端已通过**。白名单与中继配置到位后，点「使用如意账号登录」→ IAM SSO 登录页 →
用户输入账号密码 → 深链回跳 → 设备在账号下注册 → 进入「切换主机」列表，全流程在真机完成。
剩余工作只有：Android 端尚未实现如意客户端的「设备授权码（配对码）」登录入口。

### 补齐前置的操作记录（2026-12-01 已执行）

IAM 管理台 → OIDC 客户端 → `dsh-remote-mobile` → `redirect_uri` 增加
`ruyiapp://auth/ruyiapk/callback`（保留原有全部条目）。当前登记值为：

```
["dshgo://auth/callback","http://localhost:5173/auth/callback",
 "ruyiai://auth/callback","https://118.196.18.181:8443/app/callback",
 "https://10.10.117.11:26080/auth/callback","https://ai-relay.thchengtay.com/app/callback",
 "ruyiapp://auth/ruyiapk/callback"]
```

若直接操作数据库，等价语句为（先备份该行 JSON）：

```sql
UPDATE iam_oidc_clients
   SET redirect_uris = JSON_ARRAY_APPEND(redirect_uris, '$', 'ruyiapp://auth/ruyiapk/callback')
 WHERE client_id = 'dsh-remote-mobile';
```

中继侧发布含本分支 `apps/server` 的镜像，并设置：

```
DSH_IAM_OIDC_REDIRECT_URIS=ruyiapp://auth/ruyiapk/callback
```

两项都生效后，手机端点「使用如意账号登录」即可进入 SSO 登录页，输入账号密码后深链回到
「DSH Remote IAM」并完成设备注册。

## 8. 风险与回滚

- 新包名 + 新签名不影响原有 `io.github.liguobao.dshremote`，可独立卸载。
- 回滚方式：卸载 `io.github.liguobao.dshremote.iamsso`；代码侧回退本分支即可，
  中继新增的 `DSH_IAM_OIDC_REDIRECT_URIS` 不配置时行为与之前完全一致（白名单仍只有 `dshgo`）。
- 若 IAM 不允许同一 client 挂多个自定义 scheme，需要新开 client（如 `dsh-remote-mobile-iam`），
  中继再配一套 `DSH_IAM_OIDC_*` 与 secret，现有 `dsh-remote-mobile` 不受影响。

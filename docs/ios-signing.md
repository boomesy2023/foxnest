# Foxnest iOS 安装指引（免费 Apple ID 签名）

本指引用于在你自己的 iPhone / iPad 上安装 Foxnest iOS 版，使用**免费 Apple ID** 签名，无需付费开发者账号（$99/年）。

## 先了解限制（苹果规则，无法绕过）

| 项目 | 免费 Apple ID 签名 |
|---|---|
| 费用 | ¥0 |
| 有效期 | **7 天**，到期后 App 打不开，需重连电脑重新签名 |
| 设备数 | 最多 3 台设备 |
| 分发 | 只能装自己的设备，**不能发给别人**（那需要付费账号 + App Store / TestFlight） |
| 能力限制 | 不能用推送、iCloud、App Groups 等；Foxnest 不依赖这些，无影响 |
| 每台设备 App 数 | 最多 3 个免费签名的 App |

## 前置准备

1. **Mac**：本机已装好 Xcode 27.3，iOS 工程已生成在 `src-tauri/gen/apple/`
2. **iPhone / iPad**：一台你自己的真机，系统 iOS 15+
3. **数据线**：连接手机到 Mac
4. **Apple ID**：任意普通 Apple ID 即可（不需要开发者账号）

## 安装步骤

### 1. 在 Xcode 登录 Apple ID

> **本机当前状态**：Xcode 里残留了 `Tengfei Liang (Personal Team)`（Team ID `23BUTDTYNA`）的配置，但账号凭证已失效（`missing Xcode-Username`），Xcode 会报 "No Accounts / No profiles"。**所以必须先重新登录一次**，否则命令行签名会失败——这一步涉及 Apple ID 密码和两步验证，只能手动做。

1. 打开 Xcode → 菜单栏 `Xcode` → `Settings…`（设置）→ `Accounts`（账户）
2. 如果列表里有失效的旧账号，先选中点 `-` 删除
3. 点左下角 `+` → `Apple ID` → 登录你的 Apple ID（完成两步验证）
4. 登录后会看到你的账号，Team 一栏显示 `Tengfei Liang (Personal Team)` —— 这就是免费个人团队
5. 登录完成后，Xcode 会自动重建凭证和 provisioning profile，之后命令行签名才能用

### 2. 打开 Foxnest iOS 工程

**不要直接双击 `foxnest.xcworkspace` 打开工程。** 直接打开后按 `Cmd + R` 会报：

```
failed to read .../gen/apple/.tauri/cli-options-server.json
Command PhaseScriptExecution failed with a nonzero exit code
```

原因：Xcode 里的 `Build Rust Code` 脚本依赖 Tauri CLI 提供的参数服务，必须由 CLI 启动。

请在项目根目录执行：

```bash
cd foxnest
pnpm tauri ios run --open
```

这个命令会：

1. 执行 `pnpm build:app` 构建前端；
2. 启动 Tauri CLI 参数服务，生成 `src-tauri/gen/apple/.tauri/cli-options-server.json`；
3. 自动用 Xcode 打开 `src-tauri/gen/apple/foxnest.xcworkspace`。

**保持这个终端窗口运行，不要关闭。** Xcode 构建期间脚本会持续依赖这个服务；关掉终端就等于关掉服务，下一次 `Cmd + R` 又会失败。

> 如果需要热更新开发模式，改用：
>
> ```bash
> pnpm tauri ios dev --open --host <Mac 的局域网 IP>
> ```
>
> 手机需和 Mac 在同一局域网；`vite.config.ts` 已按 `TAURI_DEV_HOST` 监听对应地址。

### 3. 配置签名

1. 在 Xcode 左侧选中工程，选择 target `foxnest_iOS`
2. 切到 `Signing & Capabilities`（签名与能力）标签
3. 勾选 `Automatically manage signing`（自动管理签名）
4. `Team` 下拉选择你刚登录的 `你的名字 (Personal Team)`
5. `Bundle Identifier` 默认是 `com.ifox.foxnest`：
   - 如果 Xcode 报 "Bundle identifier is not available"（已被占用），改成一个全局唯一的值，例如 `com.你的名字.foxnest.reader`
   - 改完后 Tauri 侧无需同步，这个 ID 只用于本机签名

### 4. 手机端准备

1. 用数据线把手机连到 Mac，手机弹窗问"是否信任此电脑"时点 **信任** 并输入锁屏密码
2. **iOS 16+ 必须开启开发者模式**：手机 `设置` → `隐私与安全性` → `开发者模式` → 开启 → 按提示重启并确认
3. 在 Xcode 顶部设备下拉框选择你的手机（不是模拟器）

### 5. 编译并安装

1. 确认第 2 步的 `pnpm tauri ios run --open` 终端仍在运行
2. 在 Xcode 顶部设备下拉框选择你的手机
3. 在 Xcode 里按 `Cmd + R`（或点运行按钮 ▶）
4. 首次编译较慢（要编译 Rust 核心），耐心等待
5. 编译完成后 App 会自动装到手机上

如果报 `Command PhaseScriptExecution failed with a nonzero exit code`，先看构建日志具体错误：

- 出现 `cli-options-server.json` 或 `failed to connect to the Tauri CLI`：说明 Tauri CLI 没在运行。关掉 Xcode，重新执行 `pnpm tauri ios run --open`，再从新打开的 Xcode 里点运行。
- 出现 `pnpm: command not found`：Xcode 的 shell 不加载 nvm。已把 `src-tauri/gen/apple/foxnest.xcodeproj/project.pbxproj` 里的 `Build Rust Code` 脚本改成绝对路径调用，并注入 PATH：

  ```sh
  export PATH="/Users/ifox/.nvm/versions/node/v26.13.0/bin:/Users/ifox/.cargo/bin:/opt/homebrew/bin:$PATH"
  /Users/ifox/.nvm/versions/node/v26.13.0/bin/pnpm tauri ios xcode-script ...
  ```

  如果重新生成了 iOS 工程（`pnpm tauri ios init` / `build`），这个改动会被覆盖，需要重新应用。

### 6. 信任开发者（首次安装必做）

首次打开会提示"未受信任的企业级开发者"，去手机：

```
设置 → 通用 → VPN 与设备管理 → 你的 Apple ID → 信任
```

之后就能正常打开 Foxnest 了。

## 7 天后续签

App 打开时提示 "Unable to Verify App"（无法验证 App）说明签名过期：

1. 手机连上 Mac
2. 重新执行 `pnpm tauri ios run --open`
3. 在它打开的 Xcode 里按 `Cmd + R` 重新编译安装即可
4. **App 数据会保留**，不会丢失订阅和文章

## 本机的构建辅助（重要，供后续维护）

这台 Mac 的 `xcode-select` 指向命令行工具而非完整 Xcode，且当前环境无法 sudo 切换。为让 Tauri 构建正常，已做如下处理（都在 `/opt/homebrew/bin`，需要时检查是否还在）：

- `xcodebuild` / `xcrun` / `agvtool` wrapper：注入 `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer`
- `swift` wrapper：给 `swift build` 注入 `--disable-sandbox`（SwiftPM 沙箱在此环境会失败）

如果换机器或这些 wrapper 丢失，构建前手动 `export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer`，并确保 SwiftPM 能禁用沙箱。

## 命令行构建（可选）

```bash
cd foxnest
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
export PATH="/opt/homebrew/bin:$PATH"
pnpm tauri ios build --ci --no-sign --target aarch64
```

`--no-sign` 生成未签名包，供 Xcode 打开后再用免费账号签名；`--ci` 跳过交互式的 platform 检查。

## 当前版本功能范围（首版「核心阅读优先」）

- ✅ 订阅源管理、RSS 抓取、全文抓取、翻译、收藏、笔记、离线数据
- ⚠️ 播客：仅前台播放（切后台暂停）
- ⚠️ 应用内更新：iOS 上禁用（走 Xcode 重新安装），设置页会自动隐藏更新入口
- ⏳ 系统分享扩展剪藏、自定义 WKWebView 划词笔记：后续阶段实现

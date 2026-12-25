# 参与贡献

欢迎为 Foxnest 提交问题、改进建议与代码。本项目采用 Apache License 2.0，默认分支为 `main`。

## 开发环境

- Node.js 22+、pnpm 12+
- Rust stable（含 `aarch64-apple-darwin`、`x86_64-apple-darwin`、`aarch64-linux-android` 等目标，按所需平台安装）
- 桌面端打包：Xcode（macOS）或 Visual Studio Build Tools（Windows）
- Android 打包：JDK 21、Android SDK（含 NDK 与 build-tools）

常用命令：

```bash
pnpm install
pnpm dev              # 前端开发服务
pnpm test:run         # 单元测试
pnpm exec tsc --noEmit
pnpm build            # 免费版应用构建（含 open-core 门禁所需的 dist）
pnpm build:site       # 生成静态分发站点 dist（下载页、隐私页、更新清单与 APK）
cargo check --manifest-path src-tauri/Cargo.toml
```

站点仅提供客户端下载、隐私说明与更新清单，不再提供 Web 版应用。部署站点前必须运行 `pnpm build:site`（它会清空 `dist` 并依据 `public/updates/android-arm64.json` 生成静态下载页），不要直接部署 `pnpm build` 的应用产物。

## 提交前检查

CI 会自动执行以下门禁，建议本地先跑一遍：

- 版本号一致性：`node scripts/check-versions.mjs`（`package.json`、`Cargo.toml`、`tauri.conf.json`、Android 更新清单）
- 单元测试与 TypeScript 类型检查
- 免费版构建与 open-core 门禁：`node scripts/check-open-core.mjs`（扫描 `dist`，禁止付费/账号/私有功能特征混入公开构建）
- Rust 检查：`cargo check`

## 分支与提交

- 从 `main` 切功能分支，改动聚焦单一主题；提交信息简洁中文或英文，说明「做了什么」。
- 涉及用户可见功能时，同步更新 `README.md`；涉及网络请求或本地存储时，同步核对 [PRIVACY.md](PRIVACY.md)。
- 涉及版本发布时，更新四处版本号与 Android 更新清单 `notes`，并在 GitHub Release 写中文更新说明。

## 开源边界

公开仓库只包含免费版核心功能。请勿在公开分支、Issue、PR 或提交信息中包含私有实现、密钥、凭据或授权相关内容。本地私钥、签名材料与私有目录不得提交。

## 推荐订阅源

推荐源清单的维护规则见 [README「维护推荐订阅源」](README.md#维护推荐订阅源)；提交前用 `python3 -m json.tool src/data/recommendedFeeds.json > /dev/null` 校验 JSON 格式。

## 反馈与安全

- 功能建议与一般问题：使用 [反馈模板](.github/ISSUE_TEMPLATE/feedback.md) 新建 Issue，或应用内「提交反馈」。
- 安全相关问题：请按 [SECURITY.md](SECURITY.md) 私下报告，不要公开细节。

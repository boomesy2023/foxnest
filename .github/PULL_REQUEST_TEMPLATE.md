## 改动说明

简要说明本次改动解决了什么问题、影响哪些平台。

## 验证

- [ ] `pnpm test:run` 通过
- [ ] `pnpm exec tsc --noEmit` 通过
- [ ] `pnpm build` 与 `node scripts/check-open-core.mjs` 通过
- [ ] `cargo check --manifest-path src-tauri/Cargo.toml` 通过（如涉及 Rust）
- [ ] 已在对应平台实测（桌面 / Android / 浏览器）

## 影响范围

- [ ] 涉及数据库迁移或备份格式
- [ ] 涉及网络请求或本地存储（需同步核对 PRIVACY.md）
- [ ] 涉及版本号、更新清单或发布流程
- [ ] 涉及用户可见文案（需同步更新 README）

## 备注

其他需要说明的信息（截图、复现步骤、已知限制等）。

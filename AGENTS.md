# AvatorPlat (digiavatar) 仓库工程规则

## 新功能开发流程（强制）
- **独立 Worktree 开发**：每次新建功能必须在全新 Git Worktree（`.worktrees/<feature-slug>`，分支 `feat/<feature-slug>`）中基于最新 `main` 实现，保持主工作区干净。
- **验证门禁**：实现完成后必须在 worktree 内跑通 `pnpm run typecheck`、`pnpm test`、`pnpm run build` 及必要的运行时验证，确认全部无误后提交。
- **合入、推送与清理**：合入 `main` 并推送至 `origin/main`，随后移除对应 worktree 并删除已合入的本地功能分支。
- **完整执行细则**：动手改代码前阅读并严格遵守 [.agents/rules/git-worktree-feature-flow.md](.agents/rules/git-worktree-feature-flow.md)。

---
trigger: always_on
description: 每次新建功能必须在全新 Git Worktree 中独立分支开发，全量验证通过后合入 main、推送 origin/main 并清理 worktree。
---

# 新功能 Git Worktree 开发与合入规范

每次在本仓库开发新功能、新增模块或进行跨文件改造时，必须严格按以下五步在全新 Git Worktree 中隔离完成，验证全部通过后再合入主分支并推送远端。

## 1. 创建全新 Worktree（开干前必做）
1. 在主仓库确认 `main` 工作区干净，并同步远端最新提交：`git fetch origin`（若本地 `main` 落后于 `origin/main`，先在主仓库执行 `git pull --ff-only origin main`）。
2. 为当前功能确定简短语义化标识 `<feature-slug>`（如 `avatar-voice-clone`），在 `.worktrees/<feature-slug>` 创建独立 worktree 与分支：
   ```bash
   git worktree add -b feat/<feature-slug> .worktrees/<feature-slug> main
   ```
3. **完成条件**：新 worktree 与 `feat/<feature-slug>` 分支已创建，后续所有代码读写、构建与测试命令均在 `.worktrees/<feature-slug>` 内执行，主工作区保持干净。

## 2. 在 Worktree 内开发与补测
1. 新 worktree 不包含 `.gitignore` 忽略的文件；在 worktree 内按需执行 `pnpm install --frozen-lockfile` 安装依赖（如需本地运行环境配置，按需复制或软链 `.env`，确保不提交任何敏感文件）。
2. 完成功能实现，并为新增逻辑补充或更新对应的自动化测试。

## 3. 合入前全量验证门禁
在 `.worktrees/<feature-slug>` 内依次运行并通过所有检查（全部退出码为 `0`）：
```bash
pnpm run typecheck
pnpm test
pnpm run build
```
- 若涉及 UI 交互、API 路由或运行时行为改动，须额外完成必要的启动/冒烟验证并确认无异常。
- **完成条件**：所有检查通过，且 worktree 内改动已提交至 `feat/<feature-slug>`，`git status` 干净。

## 4. 合入 `main` 并推送 `origin/main`
1. 在主仓库根目录确认当前处于 `main` 分支且工作区干净，拉取最新远端：
   ```bash
   git checkout main
   git pull --ff-only origin main
   ```
2. 若期间 `main` 有新提交，先在 worktree 内执行 `git rebase main` 并重新通过第 3 步全量验证。
3. 在主仓库合入功能分支并推送远端：
   ```bash
   git merge --no-ff feat/<feature-slug> -m "feat: <功能简述>"
   git push origin main
   ```
   （如合入过程中手动解决了冲突，合入后必须在 `main` 上重新跑通第 3 步全部验证门禁后再 push。）
4. **完成条件**：`origin/main` 已包含本次功能提交，远端推送成功。

## 5. 清理 Worktree 与已合入分支
推送成功后立即清理临时工作树与本地功能分支：
```bash
git worktree remove .worktrees/<feature-slug>
git branch -d feat/<feature-slug>
git worktree prune
```
- **完成条件**：`git worktree list` 仅保留主仓库目录，`git status` 干净。

## 例外说明
- 仅当修改属于极小的单文件文档修正或用户明确指定直接在当前分支操作时，可跳过创建 worktree。

# 外语学习系统项目补充

继承：先读用户已授权的 Obsidian Vault 根 `AGENTS.md`（通过现有连接器或客户端入口定位），按其中的层级章节接手。本文件只维护项目身份、主源和补充要求；总规则不可达时说明缺口，依据当前用户指令与已读项目资料继续可做部分。

<!-- ai-guard:start 本段由 Vault 99-系统与后台/工具/ai-guard/repo_block.md 生成，各仓库相同，勿在这里改；改模板后对每个仓库重跑 ai_guard.py install -->
## 开工第一步（任何 AI、任何电脑都一样）

1. **体检**：在仓库根运行 `python .ai-guard/ai_guard.py doctor`（Mac 用 `python3`）。它会给这个检出补装提交检查，报告没过检查就进了仓库的提交、台账与篇幅问题、真实验证计数。Claude Code、Codex、Grok 装好本机钩子后，开工会自动注入同样的现场。
2. **这台电脑第一次用**，或体检报“入口文件不是统一模板”：运行 `doctor --fix`，或直接运行 Vault 里的工具 `machine --write`（Windows：`python D:/ObsidianLiveSyncTestVault/99-系统与后台/工具/ai-guard/ai_guard.py machine --write`；Mac：`python3 ~/backup/obsidian/99-系统与后台/工具/ai-guard/ai_guard.py machine --write`）。四家 AI 的全局入口与开工钩子会变成同一份。
3. **规则只在两处**：Vault 总规则 `AGENTS.md`（Windows `D:/ObsidianLiveSyncTestVault/`，Mac `~/backup/obsidian/`）和本文件。任何 AI 的私有记忆都不是规则来源。
4. **改东西的顺序**：用户反馈先进问题台账（`.ai-guard.json` 的 `ledger.file`），找同类行或新增，写清会改到的文件（`touches`）并绑检查 → 改 → 跑检查 → 提交说明写台账号，范围外的改动写 `scope+: 原因`。旧问题又出现，先 `python .ai-guard/ai_guard.py ledger find <关键词>`。连续 3 批没经用户实测就先停，给用户验收清单。提交钩子必须通过，禁止 `--no-verify`。
<!-- ai-guard:end -->

## 1 项目身份与主源

仓库 `suifracti/yomitan`，协作分支 main。当前工程沿 Yomitan/IINA、StudyService 与 Python 保存链；独立 App 已停止，asbplayer 定制 fork 于 2026-10-21 删除，旧路线只供追溯。

- 当前交接：[youtube-study-wiring](docs/youtube-study-wiring.md)。
- 产品范围：[roadmap-2026-10](docs/roadmap-2026-10.md)；[改哪一处才能各端一起生效](docs/roadmap-2026-10.md#study-contracts)。
- 开工先读的项目记忆：[PROJECT_MEMORY](docs/PROJECT_MEMORY.md)（Vault 总规则 1.1「继承与阅读」）。
- Vault 项目 README 导航，《项目总览》承接规划、经验与当前接续摘要；Handoff/Decisions 留阶段材料。

## 2 项目访问与数据补充

保留 2026-10-23 的本项目访问约定：GPT、Claude 读写 Vault 按用户实际授予的目录/任务范围；未获相应许可时先确认，不借链接、代理或搜索扩读无关个人/高考资料。本轮全库规则治理授权只在本次范围有效。真实学习数据的读写另按相应授权。

保护笔记、卡片、模板、牌组、Anki 复习排程、词/原句/来源身份及人工内容。保留“记住它/制卡”的显式选择和同步冲突处理；临时库或 FakeAnki 的结果不证明正式库通过。凭据、词典包、媒体、会话和个人 Vault/Anki 数据不上传。

## 3 用户主 Chrome 与部署补充

- 浏览器/系统设置，包括安全、隐私、开发者及“允许 Apple 事件中的 JavaScript”，确需改变由用户决定并操作。
- 操作前确认窗口、标签、焦点和目标；无法确认时不输入。
- `dev/sync-local.py` 拒绝就先核原因；未提交差异按原流程提交后再同步，不手动复制绕过守卫。
- 调研只用一个标签页，开始/结束核对，结束关闭自己的调研页并返回原页；复盘不操作登录会话。

## 4 协作与同步补充

原项目分工为执行者实现前后端，Claude 出方案/定 UI/审查；用户当次安排优先。子代理设置继承总规则。

普通已授权代码和文档修改自检后 commit/push 到 main 并读回；费用、安装、发布和正式学习链路操作保持各自授权范围。部署文件一致、扩展重载、真实站点与学习闭环分别记录。

## 5 问题台账与自动门禁（Vault 总规则 §2.2、§3.1、§6；2026-12-12）

- **问题台账** [docs/问题台账.json](docs/问题台账.json)（视图 `docs/问题台账.md` 由 `python .ai-guard/ai_guard.py ledger write` 生成，勿手改）：用户反馈过的每类问题一行，状态唯一来源，也是回归手册。12-12 由项目记忆场景索引初建 Y01–Y131（状态「已改未实测」）。新反馈先找同类行或新增再动手，同类第二次出现先补能拦住它的测试；`touches` 为空或不全的行，在修该类问题时补上；修好并经真实使用确认后补 `fix`、`good`。公开仓库：台账只写泛称，不写个人学习数据、账号与凭据。
- **自动执行**（Vault 工具 `ai-guard`，配置 `.ai-guard.json`、副本 `.ai-guard/`）：提交前对改动的 `ext/`、`dev/`、`test/` 下 JS 跑 `vitest related`（本机没有 `node_modules` 时跳过并提示），lint-staged 照旧由 husky 跑；提交说明写台账号（如 `Y07`）且改动文件在该行 `touches` 内，范围外写 `scope+: 原因`；热页篇幅上限见 `.ai-guard.json` 的 `budgets`；每台电脑开工体检会补查没过检查就进了仓库的提交。
- **真实验证上限 3 批**：连续 3 批改动未经用户在日用扩展里确认，`dev/sync-local.py` 开头的 `ai_guard.py ship` 拒绝部署（`--dry-run`、`--manifest-only` 不受限），先给用户验收清单；用户确认后 `python .ai-guard/ai_guard.py live ok --note "<结果>"`，用户免测 `live waive --reason "<原话与日期>"`。

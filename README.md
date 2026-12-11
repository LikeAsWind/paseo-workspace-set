# Paseo Workspace Set Plugin

面向全栈多仓库协同开发的 Paseo 插件。后端直接迁入 [DeepSeek Harness Superagent](https://github.com/deepseek-ai/dsh-superagent-prototype) 官方源码，固定版本为 `8c32a9dc5d72c033816c6a8110b37f40cf94fba4`，通过 Paseo 适配层运行。

官方完整源码保存在 [vendor/dsh-superagent](vendor/dsh-superagent)，运行中的核心位于 [server/superagent](server/superagent)。15 个领域核心文件保持原样；具体复制、抽取和适配范围见 [迁移映射](server/superagent/UPSTREAM.md) 与 [许可证说明](THIRD_PARTY_NOTICES.md)。

目前接入官方 Trigger / Thread / Ticket / Assignment 生命周期、SQLite 持久化、带重试的 Effects 队列、线程追问归属、并发槽位、重启恢复、Worker 报告和人工接手规则。每个 Ticket 使用独立 Git 工作树，目标工作区须为已有提交的 Git 仓库。集合配置、跨端角色和共享契约是 Paseo 扩展。

需要 Node.js 22.19+（或 24+）、Git 和 Paseo 0.20.2+。GitHub 事件源已按仓库接入；DSH 专属运行时、原 Web 控制台及飞书事件源仍保留为原始源码；不需要安装 DSH。审批使用 Paseo 原生权限请求，不再按命令前缀自动放行。

新建团队时可搜索已有项目、浏览主机目录或直接输入路径，也可以在主机上克隆仓库或新建文件夹。克隆页可以用主机上的 `gh` 搜索 GitHub 仓库，也可以直接输入 Git 地址。选定的目录回填到团队表单，保存团队后才加入配置。新建协调会话只需填写名称，插件会在团队的“协调中心”工作区创建主协调器对话，首次创建时该工作区会出现在 Paseo 左侧列表中。多项目会话首次向某个项目委派时才创建对应的项目协调器。要使用已有对话，可在协调会话卡片选择“更换主协调器”。

数据位于 `PASEO_HOME/plugin-data/workspace-set`（默认 `~/.paseo/plugin-data/workspace-set`）。首次访问时将旧 `state.json` 集合配置导入 SQLite，保留原文件；旧 Worker 绑定与审批记录不会导入新任务引擎。恢复在插件首次读取集合或处理其 Agent Hook 时启动。

## 验证

`npm test` 运行迁移后的上游核心/队列/调度测试及 Paseo 适配回归测试；`npm run typecheck` 检查类型；`npm run verify:upstream` 核对上游快照和未修改运行模块的 SHA-256。

自动化测试覆盖适配接口和真实 Git 工作树，不替代 Paseo 实例内的完整联调。

## 共享契约与任务标题

共享契约保存的是同一集合内共同参考的接口、字段及跨项目约定。保存只更新配置，供后续新建或重新打开的会话读取；“广播已保存契约”会把当前已保存的快照加入已连线、未结束工单的输入队列，等待 Worker 处理，不会发送尚未保存的输入框内容。广播结果按接收项目计数，不代表 Worker 已读。

拓扑图的主协调器显示契约数量和前两条契约标识，点击“共享契约 · 查看”可阅读列表。主面板与工作区面板都有“已保存契约”列表，支持展开全文、复制和单独编辑；查看不会改动编辑草稿。

Worker 新会话沿用 `[项目别名] 任务标题`。协调者可通过 `dispatch_to_workspace.title` 提供简短任务名；没有提供时从任务首句提取，最长 32 字，完整任务说明保留在工单里。已有会话不批量改名。

## 控制台管理

在“协同工作台 → 设置”可以保存接单模式、评估超时（30–600 秒）、主动规则开关与指令、并发上限（1–16）。集合编辑窗口也可修改并发上限。保存检查配置版本；旧表单遇到冲突时，请重新加载配置再编辑。轮询不会覆盖未保存的草稿。

策略历史展示最近 50 次设置变更的时间、前后值和调用来源（面板、同步或内部配置）；当前宿主不提供已验证的操作者身份。团队提示词可编辑 `team/communication`、`team/scope`、`team/delivery`，预览协调者与 Worker 的插件追加指令，或恢复默认草稿后保存。预览不含宿主系统提示词及特定工单上下文；保存后重载关联的协调者与未结束工单 Worker。

在“协同工作台 → 监听”可以按仓库查看连接状态、事件统计并编辑 GitHub 配置。已启用的 GitHub 来源提供“刷新仓库标签”和“同步已保存策略”。前者使用该来源配置的 CLI 分页读取仓库 Issue 标签，读取失败保留上次成功缓存；后者重新应用已保存的允许账号名单，不从 GitHub 推断授权账号。

## 安装与调试

```bash
npm install
npm run typecheck
paseo plugin install /absolute/path/to/paseo-workspace-set
paseo plugin ls
```

修改源码后热重载并查看后台 Hook 日志：

```bash
npm run typecheck
paseo plugin reload workspace-set
paseo plugin logs workspace-set
```

## GitHub 监听

打开工作区的“工作区集合”面板 → “GitHub 监听”，为每个参与工作区分别配置：

1. 点击“从 origin 发现仓库”，绑定该工作区的 GitHub owner/repo。
2. 填写允许发起工作的 GitHub 账号；填写已登录目标机器人账号的 gh 命令或可执行文件路径。
3. 点击“检查连接”，确认账号和仓库。启用前先在协同工作台创建协调会话，并将其设为新任务接收者。
4. 打开监听开关并保存。默认接收明确 @ 监听账号的请求；观察开关可接收其他新 Issue、PR、评论或默认分支 CI，但默认不会主动接受推断任务。

每仓库独立保存游标、事件去重、权限与线程归属；同一个仓库在全部集合中只能启用一个绑定。轮询至少 60 秒，遵守 GitHub 返回的更长间隔。首次启用不回放整个仓库历史，已订阅讨论的追问、PR 审查评论、PR 合并关闭按官方规则处理。

监听账号自己的评论不会启动工作，建议使用独立机器人账号。插件不保存 Token，使用 gh 的原生登录配置；Worker 获得该仓库的账号/仓库环境和配置 CLI 的明确执行指令。暂停集合、断开连线、停用或移除绑定会停收对应来源；待发送回复不会改投到替换仓库。

GitHub 候选交给协调者的 orchestrator_route；讨论上下文可由 orchestrator_read discussion/<trigger_id> 或 github/<source_id>/… 读取；Worker 可报告 pr_number 绑定其 PR；协调者用 orchestrator_reply 回复原讨论。运行时仍在首次访问集合或处理 Agent Hook 时初始化；初始化后不要求面板持续打开。

自动化测试使用模拟 GitHub API，不发布真实评论或 PR。真实实例仍需在已安装 Paseo 的机器上重载插件并验证。


## 集合与协调会话

集合保存业务项目、职责和共享契约。保存集合后，使用“新建会话”开始独立运行；同一集合的多个会话复用左侧 Workspaces 中的协调中心，工单、历史、暂停状态和恢复数据分别保存。

多项目会话通过总协调器委派给各项目协调器，再由项目协调器按工单启动多个 Worker。只有一个 Workspace 时，直接使用主协调器 → 多 Worker。项目协调器按需创建。各项目共享本会话的 Worker 并发上限，在主协调器的“设置”中修改。

“设为新任务接收者”决定 GitHub 新任务进入哪个会话。切换查看会话不会改变接收者；已有讨论始终回到原会话。旧集合显示为“原有协调会话”，继续使用原任务库。


集合页和工作区面板提供“删除集合”：确认集合名称后，停止该集合所有会话和工单、关闭监听并解除插件绑定。默认保留业务 Workspace、代码、工作树及聊天/工单历史；可选择归档插件自动创建的协调中心。删除前在配置库保存快照，停止或关闭失败时显示重试入口，不会直接从列表消失。

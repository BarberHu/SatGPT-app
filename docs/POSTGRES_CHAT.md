# SatGPT 匿名会话数据库

阶段 0 和 1 覆盖浏览器数据身份、对话、消息、任务回执、排队和任务引用的空间索引。阶段 2 将研究区库、业务图层和工作区配置接入同一匿名身份与数据库。阶段 3 使用 PostGIS 检索空间引用，在 PostgreSQL 登记分析成果，原生会话、插件绑定和成果文件仍由 Harness 状态目录保存。旧浏览器数据保留在原站点，用户预览确认后才导入。没有用户表、账号注册和跨设备同步。浏览器凭据丢失后不能自动恢复原身份。

## 配置与权限

- 每个运行环境使用独立数据库、应用角色、迁移角色和状态目录。不要合并开发库、运行库和测试库。应用继续使用一个后端副本、一个 HTTP worker。
- 在专用数据库启用 PostGIS。迁移角色是此库的所有者，应用角色仅需登录、连接及迁移命令发放的权限。应用角色不能拥有业务表、继承迁移角色或拥有超级用户、BYPASSRLS 权限。收回无关角色的数据库连接和 schema 创建权限。
- 两个角色的连接配置分别保存在仓库外受限的 UTF-8 JSON 文件。字段包括 `host`、`port`、`dbname`、`user`、`password` 和可选 `sslmode`。远程部署应核验服务端证书。仅向应用提供普通角色的文件。不得将配置放入前端、运行绑定、Worker 环境、构建上下文或日志。
- 主状态目录默认为 `harness/state/multiuser`。开发环境使用 `harness/state/dev-multiuser`。目录下的 `postgres.json` 只保存 `config` 字段，内容为当前部署内应用连接文件的绝对路径。容器需独立挂载只读凭据、配套状态卷并设置容器内路径。
- `SATGPT_CHAT_STORAGE=auto` 对有绑定的目录使用 PostgreSQL，对未绑定目录保留 SQLite 兼容模式。迁移完成后使用 `postgresql`，正常项目启动缺少绑定、凭据、身份密钥或数据库连接时应失败。连接错误不允许静默回写旧库。
- 可选的 `SATGPT_LOCAL_PG_ROOT` 只适用于 Windows 自管的本地实例，须指向包含 `pgsql/bin/pg_ctl.exe` 和已初始化的 `data` 的可信目录。项目标准后端启动命令会检查并按需启动实例。外部服务和容器不设此项。请限制数据库监听范围，使用口令认证。

## 从 SQLite 首次离线迁移

在项目根目录使用安装了 requirements.txt 的 Python。以下命令中的大写参数代表本地参数，不能传递真实口令。首次使用全新空状态时，可先在隔离的未绑定目录下用兼容模式初始化空库及签名密钥，再停机导入。

1. 停止接纳任务，待任务和图层重载完成后停止该实例。保全源码、环境文件、原构建及整个状态目录，包含 `identity.key`、`dsh-home`、`artifacts` 和其他原生文件。对 SQLite 使用在线备份 API 或静止的一致性副本并执行完整性检查。保留原始文件，使用备份副本导入。
2. 先在独立数据库演练。禁止多个控制器使用同一个状态目录。使用迁移角色执行以下命令。

```powershell
python -m database.manage upgrade --config MIGRATOR_JSON --app-role APP_ROLE
python -m database.manage import --config MIGRATOR_JSON --state SNAPSHOT_DIRECTORY --label SOURCE_NAME
python -m database.manage verify --config MIGRATOR_JSON --state SNAPSHOT_DIRECTORY --label SOURCE_NAME
```

3. 升级通过 Alembic 执行。导入要求当前格式的 SQLite 数据库，校验完整性、外键、未结束任务、身份密钥摘要和来源摘要。操作在一个事务内完成。每条消息按原数组顺序产生序号，保留任务 ID、原生会话、删除标记、历史空间引用和工具展示数据。部分旧对话在升级前可能已经丢失早期消息，导入不会猜测或补写缺失内容。
4. `verify` 核对迁移时的静态快照。在重新开放业务前执行。相同来源重复导入会核对结果，不会追加重复行。已有新写入时不得以旧快照覆盖或强行合并。运行中控制器持有数据库锁，离线导入和核对需要先停机，或使用独立恢复库。
5. 配置状态目录绑定和启动模式，再启动原网关与后端。核对 `/readyz` 和 `/health` 中的 `harness.storage`，预期为 `postgresql`。用原浏览器核验历史。不得读取或复制站点 Cookie。
6. 备份数据库和角色配置，使用 `pg_dump -Fc` 和 `pg_restore --exit-on-error --single-transaction` 向独立数据库执行恢复演练。预置匹配的角色及 PostGIS 扩展。备份应用状态文件与数据库时应在同一停写窗口完成。配置文件及备份只供本机受控使用。

## 读写协议

`core.data_owners` 保存既有匿名标识。普通请求在事务内设置已验签的 owner，行级策略针对当前事务执行。未设置身份时不返回私人记录。调度器用受限函数获得待处理任务标识，再进入对应的身份上下文。队列领取仍由单控制器串行协调，独占锁防止第二实例误触发中断恢复。运行时丢失数据库会话锁需检查数据库并重启后端。

`core.messages` 按记录追加，图层重载和缩略图只修改对应回复的图层信息。完整历史接口继续兼容现有前端。新增 `GET /api/harness/conversations/{id}/messages?limit=50`，每页 1 至 100 条，返回按时间正序排列的消息。将 `next_before` 用作下一次请求的 `before`，直至为空。模型上下文仍由原生运行时处理。

`gis.geo_data` 保留空间引用及其来源，真实覆盖几何使用 SRID 4326 和 GiST 索引。只有外包矩形时不创建虚假的覆盖面。工具通过仅本机可达、绑定单个任务且可撤销的授权读取或发布空间引用。历史重载只能读取，工具不直接连接 PostgreSQL。研究区库与任务空间索引分别保存，执行与重放继续使用任务提交时的几何快照。

## 从阶段 1 升级到阶段 2

阶段 2 的数据库版本为 `0002_workspace`。当前 `upgrade` 会执行到最新版本，跨阶段升级也要完成下文的成果核对。先在独立库恢复备份并演练。正式切换时确认没有活动任务，停后端，备份数据库、完整状态目录、配置、源码和前端构建。已有 PostgreSQL 实例不要重新从 SQLite 导入。

| 数据 | 保存位置 | 一致性与使用方式 |
| --- | --- | --- |
| 已保存研究区 | `gis.study_areas`、`gis.study_area_revisions` | 原始面和属性存为 GeoJSON，数据库生成 4326 MultiPolygon 并建立 GiST 索引。创建、编辑、软删除、恢复和版本快照在同一事务内完成。导入保留已有版本号，仅从可用版本开始记录。 |
| 业务图层 | `gis.business_layers` | 按匿名身份、命名空间、存储键和 ID 分区。支持按 ID 查询、批量解析、增量更新、整组替换。`study_areas/saved` 是已保存研究区的只读投影。 |
| 工作区配置 | `workspace.settings` | 地图视角、底图、网格与 3D 开关，静态选区、图层参数、顺序、透明度与可见性，道路等级和建筑覆盖范围，推理偏好及各对话的选区和图层显示状态。仅保存重建所需配置，刷新时重新请求地图服务。 |
| 旧数据导入回执 | `migration.workspace_imports` | 每项和回执在同一事务中保存。已有同键数据优先，重复导入不覆盖修改或复活删除记录。失败项可重试。 |

`GET /api/workspace` 读取当前身份的配置，`PUT /api/workspace` 按键检查版本，`POST /api/workspace/import` 每次导入一项。`/api/study-areas` 提供研究区读写，`/{id}/revisions` 返回可追溯快照。导出仍由前端从已读取的记录生成 GeoJSON。`/api/business-layers` 及原有查询和同步接口共享相同的身份校验。身份来自服务端验证的浏览器会话，应用连接在事务内绑定身份并由行级策略隔离。切换身份或版本冲突会阻止旧页面覆盖新数据。网络故障时保留本页未同步的配置，按提示重试，关闭前确认已保存。

### 旧浏览器数据

1. 在**原浏览器、原站点地址和端口**打开 **Intelligent analysis → Saved areas → Import browser data**。预览在本机读取旧 IndexedDB 与白名单内的设置，默认全部未选。共享设备上只勾选自己的条目。
2. 点击 **Import selected**，核对导入、保留、失败项。会话级配置只能关联当前匿名身份拥有且尚未删除的对话。无效或无法归属的数据仍留在原浏览器。导入不会自动读取其他浏览器、端口或设备。
3. 保存正在编辑的草稿后点 **Reload workspace**。核对原有研究区、已删除记录、图层和视角。重要研究区可另行导出 GeoJSON。保留站点 Cookie 和服务端身份签名状态，清站点数据会失去原匿名身份的访问权。

标签页当前模式和所选对话、未发送草稿、设备上的已读标记与诊断开关不作为共享工作区配置。成果文件及原生运行状态继续使用状态目录。未绑定的 SQLite 兼容实例仍采用原浏览器存储路径。数据库异常时 PostgreSQL 实例不会自动改写旧库。

## 阶段 3 的空间检索与分析成果

对运行库、开发库等环境分别操作。升级前等待任务、缩略图和图层重载完成，停后端，执行上述整套备份。使用匹配的迁移角色、应用角色和状态目录。首次从 SQLite 执行 `import` 时已在同一事务中调用 `catalog`。

```powershell
python -m database.manage upgrade --config MIGRATOR_JSON --app-role APP_ROLE
python -m database.manage catalog --config MIGRATOR_JSON --state STATE_DIRECTORY
```

1. 确认 Alembic 版本为 `0003_spatial`。核对原有 12 张表的行数和内容摘要、成果表的行级策略和空间索引。核对时排除业务写入。
2. `catalog` 核验身份密钥摘要并获取控制器锁。按未删除对话中已完成任务的回执、消息和空间引用登记成果。不会按目录名推测无关联文件的所有者。输出中没有出现的计数项为零。检查 `missing` 和 `changed`，从可信备份恢复对应文件后重新运行。仅缺失且从未记录摘要的文件可补录，已保存的摘要不会被新文件覆盖。
3. 用升级后的备份在独立库还原，再核对数据。用原状态目录启动后端，检查 `/readyz`、`/health`、历史、图层重载、缩略图和下载。保留同一时间点的数据库与状态文件，单独还原数据库无法找回文件。

### 检索与访问边界

- 工具请求只可访问当前匿名身份和对话中的研究区快照、已完成任务及当前运行任务的空间引用。重载只能按引用读取。类型、日期和范围在数据库中筛选，日期区间含开始日、不含结束日。中英文关键词排序沿用原规则。元数据不返回完整几何或本机路径。
- `ST_Covers` 与 `ST_Intersects` 区分完整覆盖和部分相交。缺少真实覆盖面的记录只能按外包框匹配，标为 `bbox_overlap_only`，不能用来证明完整覆盖。检索结果优先返回文件可用的引用。
- `core.artifacts` 按身份、对话和任务保存相对路径、类别、字节数、SHA-256 和登记时间。PNG、GeoJSON、GeoTIFF 及内部洪水掩膜仍在状态目录。应用角色仅能查询和插入。读取前校验文件，文件缺失、被替换或路径不合法时拒绝下载。
- `GET /api/harness/conversations/{conversation_id}/tasks/{task_id}/artifacts` 返回当前身份已完成任务的成果列表。只有当前输出允许下载且校验通过的成果提供站内链接。内部掩膜和计算参数无下载链接。无权访问、已删除、任务不匹配或未完成时返回 404。SQLite 兼容实例不提供此清单。

## 验证和回退

`scripts/tests/test_postgres.py` 需要专用的 `satgpt_test` 数据库，提前完成 upgrade。把 `SATGPT_PG_TEST_CONFIG_DIR` 指向含 `satgpt_test_app.json` 和 `satgpt_test_migrator.json` 的隔离目录。运行 `python -m unittest scripts.tests.test_postgres -v`。测试在临时目录和独立身份下写入模拟任务，禁止指向运行库。另执行 `scripts/tests` 与 `harness/tests` 的 unittest 回归及前端测试。

未接收新写入时，可停机并在隔离目录恢复原源码、环境配置及对应的完整旧状态，先验证后切换。已有新写入后先停止写入并备份新数据库与成果文件。优先修复 PostgreSQL，或在独立环境完成经验证的增量反向迁移。不得直接移除绑定、覆盖密钥或以旧 SQLite 替换新数据。

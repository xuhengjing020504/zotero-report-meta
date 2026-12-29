addon-name = Zotero 研报元数据识别

# 设置面板
zotero-report-meta-prefs-automation = 自动化与识别范围
zotero-report-meta-prefs-auto-enabled = 自动识别新增研报附件
zotero-report-meta-prefs-settle-delay = 附件稳定等待延迟（毫秒）
zotero-report-meta-prefs-excluded-collections = 排除的分类 Key（逗号分隔）
zotero-report-meta-prefs-forced-collections = 强制按研报识别的分类 Key（逗号分隔）

zotero-report-meta-prefs-recognition = 识别策略
zotero-report-meta-prefs-recognition-mode = 识别模式
zotero-report-meta-prefs-mode-text-first-vlm = 文本优先，低质量回退视觉模型（VLM）
zotero-report-meta-prefs-mode-multimodal-always = 始终使用多模态（VLM）
zotero-report-meta-prefs-mode-text-only = 仅文本识别
zotero-report-meta-prefs-confidence-threshold = 低置信度人工复核阈值（0–1）

zotero-report-meta-prefs-text-provider = 文本大模型（Text LLM）配置
zotero-report-meta-prefs-vlm-provider = 视觉/多模态大模型（VLM）配置
zotero-report-meta-prefs-vlm-same-as-text = 视觉模型复用文本模型的接口地址、模型名与 API Key
zotero-report-meta-prefs-provider-type = 接口类型
zotero-report-meta-prefs-provider-openai = OpenAI 兼容接口
zotero-report-meta-prefs-provider-gemini = Google Gemini
zotero-report-meta-prefs-base-url = 接口基础地址（Base URL）
zotero-report-meta-prefs-model = 模型名称
zotero-report-meta-prefs-api-key = API Key
zotero-report-meta-prefs-test-connection = 测试连接

zotero-report-meta-conn-idle = 尚未测试
zotero-report-meta-conn-testing = 正在测试模型连接…
zotero-report-meta-conn-ok = 连接成功：{ $message }
zotero-report-meta-conn-failed = 连接失败：{ $message }

zotero-report-meta-prefs-postprocess = 后处理与附件重命名
zotero-report-meta-prefs-auto-abstract = 提取核心摘要并写入 Zotero 摘要字段
zotero-report-meta-prefs-auto-normalize = 标准化机构、行业与评级名称
zotero-report-meta-prefs-auto-tags = 自动写入命名空间标签（report/*）
zotero-report-meta-prefs-title-rules = 研报标题规则（JSON）
zotero-report-meta-prefs-title-rules-hint = 默认识别晨报、周报和月报。titleCore 匹配去掉机构及当期日期后的题名，aliases 可列出同一系列的其他名称，seriesTitle 写入系列名称。按顺序套用第一条字段齐全的规则，填 [] 停用。可右键预览效果。
zotero-report-meta-prefs-title-rules-error = 规则格式有误，仍使用上次保存的规则。请检查下方提示。
zotero-report-meta-prefs-rename-mode = 主 PDF 附件命名
zotero-report-meta-prefs-rename-zotero = 跟随 Zotero 设置
zotero-report-meta-prefs-rename-custom = 使用插件模板
zotero-report-meta-prefs-rename-off = 不更改文件名和附件标题
zotero-report-meta-prefs-rename-hint = 跟随 Zotero 时，使用「设置 → 常规」里的自动重命名开关和文件名格式。重命名后，主附件在列表中显示为「PDF」，手动填写的附件标题会保留。
zotero-report-meta-prefs-rename-template = 附件重命名模板
zotero-report-meta-prefs-rename-max-length = 文件名最大长度（字符数）

zotero-report-meta-prefs-performance = 并发与速率限制
zotero-report-meta-prefs-max-concurrency = 最大并发请求数
zotero-report-meta-prefs-request-interval = 最小请求间隔（毫秒）

zotero-report-meta-prefs-aliases = 自定义别名映射表（JSON）
zotero-report-meta-prefs-custom-institutions = 自定义机构别名 JSON
zotero-report-meta-prefs-custom-sectors = 自定义行业别名 JSON

zotero-report-meta-prefs-categories = 自定义研报类目与动态字段模板
zotero-report-meta-prefs-categories-desc = 可新增独立研报类目（或按 ID 覆盖内置类目），每个类目可配置专属识别字段；右侧面板与 LLM 提示词将随类目动态切换。
zotero-report-meta-prefs-preset-expert = + 导入预设：专家访谈纪要
zotero-report-meta-prefs-preset-bp = + 导入预设：一级市场 BP
zotero-report-meta-prefs-new-template = + 新建空白类目
zotero-report-meta-prefs-sync-searches = 一键生成/刷新左侧类目视图
zotero-report-meta-prefs-select-template = 选择要编辑的类目
zotero-report-meta-prefs-save-template = 保存当前类目模板
zotero-report-meta-prefs-rollback-template = 回滚到上一版本
zotero-report-meta-prefs-delete-template = 删除自定义类目
zotero-report-meta-prefs-tpl-id = 类目 ID（英文标识）
zotero-report-meta-prefs-tpl-label = 类目显示名称
zotero-report-meta-prefs-tpl-tag-prefix = 标签前缀
zotero-report-meta-prefs-tpl-item-type = 底层 Zotero 类型
zotero-report-meta-prefs-tpl-description = 提取提示描述（给 AI 看）
zotero-report-meta-prefs-tpl-subtypes = 细分类型枚举（逗号分隔）
zotero-report-meta-prefs-tpl-fields = 该类目的专属字段
zotero-report-meta-prefs-add-field = + 添加字段
zotero-report-meta-prefs-custom-categories-json = 高级：自定义类目模板 JSON（与上方编辑器双向同步）

zotero-report-meta-prefs-memory = AI 记忆库与模板自演化
zotero-report-meta-prefs-memory-desc = 在独立伴生 SQLite（report-meta.sqlite）中沉淀抽取历史、人工纠偏与经验记忆，并自动导出 Markdown/JSON 镜像；AI 可据此生成模板更新提案，经你批准后生效并支持版本回滚。
zotero-report-meta-prefs-memory-enabled = 启用记忆库记录与历史规则注入
zotero-report-meta-prefs-reuse-unchanged = 启用记忆库时，跳过文件和提取配置未变的已完成条目。修改本地规则后可右键重跑，强制识别仍会请求模型。
zotero-report-meta-prefs-memory-auto-mirror = 每次识别/演进后自动同步 Markdown 与 templates.json 镜像
zotero-report-meta-prefs-memory-export-dir = 可选外部镜像导出目录（如 Obsidian 仓库路径）
zotero-report-meta-prefs-memory-topk = 每次识别注入的历史规则条数（Top-K）
zotero-report-meta-prefs-run-reflection = 分析记忆并生成模板提案
zotero-report-meta-prefs-export-mirror = 立即导出 Markdown/JSON 镜像
zotero-report-meta-prefs-refresh-proposals = 刷新待审提案
zotero-report-meta-prefs-proposals-header = 待审批模板演化提案（批准后自动升级版本）

# 条目与分类右键菜单
zotero-report-meta-menu-root =
    .label = 研报元数据
zotero-report-meta-menu-recognize-items =
    .label = 识别研报元数据
zotero-report-meta-menu-force-recognize-items =
    .label = 强制按研报识别（VLM / 重新提取）
zotero-report-meta-menu-recognize-as-category =
    .label = 按指定类目识别
zotero-report-meta-menu-recognize-collection =
    .label = 识别当前分类下的研报
zotero-report-meta-menu-recognize-collection-recursive =
    .label = 识别当前分类及子分类下的研报
zotero-report-meta-menu-recognize-collection-unprocessed =
    .label = 仅识别未处理的 PDF
zotero-report-meta-menu-normalize-items =
    .label = 标准化机构/行业与标签
zotero-report-meta-menu-rename-attachments =
    .label = 预览并应用标题和 PDF 命名规则…
zotero-report-meta-menu-replay =
    .label = 从识别记录预览并重跑标准化和命名…
zotero-report-meta-menu-undo-naming =
    .label = 撤销本资料库上次本地整理…

zotero-report-meta-preview-naming = 预览标题和 PDF 命名
zotero-report-meta-preview-replay = 预览从识别记录重新计算的字段
zotero-report-meta-preview-undo = 撤销本资料库上次本地整理
zotero-report-meta-preview-summary = 待修改 { $changed } 项，未改动 { $unchanged } 项，跳过 { $skipped } 项，失败 { $failed } 项
zotero-report-meta-preview-hint = 只修改勾选的条目，无需调用模型。文件名重复时 Zotero 可能添加序号。
zotero-report-meta-preview-undo-hint = 下方列出本资料库上一批可恢复的条目。已被修改的条目会跳过，原文件名被占用时不会覆盖。
zotero-report-meta-preview-all = 全选
zotero-report-meta-preview-field = 字段
zotero-report-meta-preview-before = 当前值
zotero-report-meta-preview-after = 修改后
zotero-report-meta-preview-tags = 标签增减
zotero-report-meta-preview-filename = PDF 文件名
zotero-report-meta-preview-attachmentTitle = 附件标题
zotero-report-meta-preview-selected = 已选 { $count } 项
zotero-report-meta-preview-apply = 应用所选修改
zotero-report-meta-preview-restore = 恢复所选条目
zotero-report-meta-menu-mark-reviewed =
    .label = 标记为已复核
zotero-report-meta-menu-toggle-lock =
    .label = 切换元数据锁定状态

# 条目列表自定义列
zotero-report-meta-col-category = 研报类别
zotero-report-meta-col-subtype = 细分类型
zotero-report-meta-col-institution = 发布机构
zotero-report-meta-col-entity = 标的/主体
zotero-report-meta-col-rating-period = 评级/报告期
zotero-report-meta-col-status = 识别状态

# 右侧条目信息面板区块
zotero-report-meta-pane-header = 研报元数据
zotero-report-meta-pane-locks = 保护字段
zotero-report-meta-pane-locks-hint = 勾选后仍可手动编辑。重新识别、强制识别和本地规则都将保留勾选字段的值。
zotero-report-meta-pane-field-title = 标题
zotero-report-meta-pane-field-shortTitle = 短标题
zotero-report-meta-pane-field-date = 日期
zotero-report-meta-pane-field-authors = 作者
zotero-report-meta-pane-field-abstractNote = 摘要
zotero-report-meta-pane-field-seriesTitle = 系列名称
zotero-report-meta-pane-field-reportNumber = 报告编号
zotero-report-meta-pane-field-category = 研报大类
zotero-report-meta-pane-field-subtype = 细分类型
zotero-report-meta-pane-field-institution = 发布机构
zotero-report-meta-pane-field-entity = 标的/主体
zotero-report-meta-pane-field-ticker = 证券代码
zotero-report-meta-pane-field-market = 所属市场
zotero-report-meta-pane-field-sector = 所属行业
zotero-report-meta-pane-field-rating = 投资评级
zotero-report-meta-pane-field-target-price = 目标价
zotero-report-meta-pane-field-period = 报告期
zotero-report-meta-pane-field-analysts-certs = 分析师执业编号
zotero-report-meta-pane-field-confidence = 识别置信度
zotero-report-meta-pane-field-method = 识别方式
zotero-report-meta-pane-field-status = 状态
zotero-report-meta-pane-btn-recognize = 重新识别（请求模型）
zotero-report-meta-pane-btn-reextract-vlm = VLM 重新识别
zotero-report-meta-pane-btn-rename = 重命名 PDF
zotero-report-meta-pane-btn-review = 标记已复核
zotero-report-meta-pane-btn-lock = 锁定
zotero-report-meta-pane-btn-unlock = 解锁
zotero-report-meta-pane-btn-reextract-category = 按当前类目重新识别
zotero-report-meta-pane-empty = 尚未记录 Report-* 结构化元数据。
zotero-report-meta-info-category = 研报类目
zotero-report-meta-info-highlights = 研报摘要字段

# 进度与通知
zotero-report-meta-progress-title = 研报元数据识别
zotero-report-meta-progress-naming = 研报标题和 PDF 命名
zotero-report-meta-progress-replay = 重跑本地规则
zotero-report-meta-progress-undo = 撤销本地整理
zotero-report-meta-progress-undo-empty = 本次启动以来，此资料库没有可撤销的本地整理记录。
zotero-report-meta-progress-naming-summary = 已更新 { $changed } 项，未改动 { $unchanged } 项，跳过 { $skipped } 项，失败 { $failed } 项
zotero-report-meta-progress-pause = 暂停
zotero-report-meta-progress-resume = 继续
zotero-report-meta-progress-cancel = 取消
zotero-report-meta-progress-scanning = 正在扫描分类条目…
zotero-report-meta-progress-item = 正在识别“{ $title }”（{ $done }/{ $total }）…
zotero-report-meta-progress-vlm-fallback = 正在回退至 VLM 识别“{ $title }”…
zotero-report-meta-progress-rate-limit = 请求频率受限，{ $seconds } 秒后重试“{ $title }”（第 { $attempt } 次）
zotero-report-meta-progress-complete = 识别完成
zotero-report-meta-progress-cancelled = 识别已取消
zotero-report-meta-progress-summary = 成功：{ $succeeded }，待复核：{ $needsReview }，已跳过：{ $skipped }，失败：{ $failed }
zotero-report-meta-progress-failed = 识别失败：{ $message }

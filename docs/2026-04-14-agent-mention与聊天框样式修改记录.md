# 2026-04-14 Agent Mention 与聊天框样式修改记录

## 1. 文档目的

这份文档用于记录本轮对 `Agent` 聊天输入与聊天框样式的实际改动，方便：

- 后续继续迭代 UI 时快速建立上下文
- 让 AI 在后续会话中快速理解当前实现，不必重新读完整对话
- 区分“已经落地的实现”与“还没做的长期方案”

项目位置：`E:\GMS\Flood\SatGPT-app`

---

## 2. 本轮改动的本质

这次改动不是在做“全新聊天系统”，而是在现有 `CopilotChat` 基础上做两件事：

1. 给 `Agent` 模式增加 `@mention` 输入能力
2. 把 `Agent` 聊天框的交互和视觉收敛到更接近 `Ask` 模式的工具型风格

更精确地说：

```text
不是：重写 CopilotKit 聊天内核
而是：复用 CopilotChat + 自定义 Input/UserMessage + 覆盖样式
```

这条路线的 ROI 更高，因为它没有把项目拖进 `contenteditable / 富文本编辑器` 的大坑里。

---

## 3. 这次真正新增/修改了什么

### 3.1 Agent 输入框支持 `@mention`

已实现能力：

- 输入 `@` 后弹出候选列表
- 支持 AOI、核心分析层、已确认推荐层的候选引用
- 支持键盘上下选择、`Enter/Tab` 选中、`Esc` 关闭
- 一条消息内支持多个 mention
- 发送时会自动追加轻量 metadata block
- 聊天气泡里只显示用户可见文本，不显示内部 metadata

发送协议采用：

```text
<<SATGPT_MENTION_CONTEXT>>
{"mentions":[...]}
<<END_SATGPT_MENTION_CONTEXT>>
```

注意：

- 这里传的是轻量对象引用元信息，不是完整 GeoJSON
- `@` 的语义是“引用当前前端已知对象”，不是“把原始业务对象直接塞给 Agent”

### 3.2 `@mention` 的渲染方式

当前方案不是富文本 token 编辑器，而是：

```text
真实输入：textarea
视觉高亮：mirror 层
mention 跟踪：基于 start/end 区间
```

这意味着它是“轻量模拟 mention”，不是 Slack/Notion 那种真 token 输入框。

### 3.3 中文输入与光标错位问题已修

本轮中间出现过两个典型问题：

- 输入法组合输入时，透明 textarea 导致中文上屏异常
- mention 高亮曾使用额外包裹效果，导致 mirror 层与真实 textarea 的宽度不一致，从而让光标视觉位置偏掉

最后收敛方案：

- 组合输入期间切回真实 textarea 显示
- 避免使用会撑开文字宽度的样式
- 当前 mention 最终只保留蓝色文字，不再有额外胶囊描边

### 3.4 Agent 聊天气泡与侧边聊天记录去除了 metadata 噪音

用户发送后，内部 payload 虽然追加了 metadata block，但：

- `CopilotChat` 用户气泡只显示可见文本
- 右侧 `AgentPanel` 聊天记录也只显示可见文本

所以用户界面不会看到 `<<SATGPT_MENTION_CONTEXT>> ...` 这类内部结构。

### 3.5 Agent 聊天框样式被压回“工具型”

这轮 UI 调整的结论是：

```text
不要做成厚重的展示卡片
而要尽量贴近 Ask 模式的紧凑工具条感
```

已落地的结果：

- 去掉了多余的中间浅色背景壳
- 去掉了 assistant 消息上浮现的复制/重试/点赞/点踩按钮
- 默认 `Agent` 状态改为折叠态，更接近 `Ask` 的简洁入口
- 点击折叠态后再展开完整 Agent 聊天区
- 顶部收起 handle 保留，但风格已简化

---

## 4. 涉及文件

本轮核心涉及以下文件：

### 新增文件

- `frontend/src/components/AgentChatInput.js`
- `frontend/src/components/AgentChatInput.css`
- `frontend/src/components/AgentUserMessage.js`
- `frontend/src/utils/mentionUtils.js`

### 修改文件

- `frontend/src/components/ChatBox.js`
- `frontend/src/components/AgentPanel.js`

其中职责分工如下：

### `frontend/src/components/ChatBox.js`

负责：

- 给 `CopilotChat` 接入自定义 `Input`
- 给 `CopilotChat` 接入自定义 `UserMessage`
- 注入 agent mention 相关 instructions
- 管理 `Agent` 折叠态 / 展开态
- 覆盖 `CopilotKit` 默认聊天 UI 的部分样式

### `frontend/src/components/AgentChatInput.js`

负责：

- `@mention` 候选查询与插入
- mirror 层高亮渲染
- metadata block 组装
- 输入法组合态处理
- Enter 发送 / Stop 按钮逻辑

### `frontend/src/components/AgentChatInput.css`

负责：

- 输入框容器样式
- send 按钮样式
- mention 下拉样式
- mention 高亮样式

### `frontend/src/components/AgentUserMessage.js`

负责：

- 自定义用户消息渲染
- 隐藏 metadata block，只展示用户原始可见文本

### `frontend/src/utils/mentionUtils.js`

负责：

- metadata block 拼装与清洗
- 从消息内容中提取可见文本
- mention 候选构建
- mention 区间修复与去重

### `frontend/src/components/AgentPanel.js`

本轮只和 mention 相关地做了一件事：

- 聊天记录区展示时，统一用 `extractVisibleMessageText` 去掉 metadata block

---

## 5. 当前最终行为

### 5.1 Agent 模式默认行为

- 切到 `Agent` 模式时，默认显示为折叠态
- 折叠态视觉上更接近 `Ask` 模式
- 点击折叠态输入入口后，展开完整 `CopilotChat`

### 5.2 Agent 模式展开后

- 顶部会显示收起 handle
- 中间是 CopilotChat 消息区
- 下方是支持 `@mention` 的自定义输入框
- 最底部保留 `Ask / Agent` 切换与左侧操作按钮

### 5.3 `@mention` 当前视觉效果

当前最终收敛版本为：

- 不使用填充背景
- 不使用外描边或内描边
- 只保留蓝色文字来表示引用对象

也就是：

```text
@AOI / @图层
仅靠蓝色文本区分
```

这是为了避免 mirror 层样式过重，重新引发光标位置错位问题。

---

## 6. 本轮重要设计取舍

### 6.1 为什么没有做真正的富文本 token

因为真正的 token mention 不是“加个样式”那么简单，而是要升级输入组件内核：

```text
textarea
-> contenteditable / Slate / Lexical / token editor
```

这会引入：

- 光标管理
- 中文输入法兼容
- token 删除/拆分/粘贴
- 普通文本与 token 混排

所以当前版本刻意停在 ROI 更高的第一阶段：

```text
先做稳定可用的 @ 引用系统
而不是立即进入富文本编辑器重构
```

### 6.2 为什么 mention 最终只保留蓝色文字

因为之前尝试过：

- 胶囊背景
- 外扩阴影
- 描边包裹

这些虽然更“像 token”，但也更容易让 mirror 层的视觉宽度和真实 textarea 产生偏差，重新引发光标错位。

最终版本选择最保守但最稳的方案：

```text
功能优先于装饰
```

---

## 7. 已知限制

### 7.1 还不是真正的富文本 mention 输入框

当前实现依旧属于：

```text
textarea + mirror + 字符串区间维护
```

所以它能稳定工作，但不是长期“终极形态”。

### 7.2 还不支持“@任意业务图层后直接把完整 GeoJSON 送进 Agent”

当前 mention 数据源只复用已有前端状态：

- 当前 AOI
- 已选核心图层
- 已确认推荐图层

并没有新建统一的 `businessLayerStore`。

因此现在的 `@` 语义是：

```text
引用已知对象
```

而不是：

```text
上传任意业务对象并作为运行时 payload 传入 Agent
```

### 7.3 顶部 handle 仍然只是轻量收起控件

它现在是可以工作的，但不代表已经是最终视觉稿。  
如果后续要做更干净的视觉，可以继续二选一：

- 更极简：只保留短横，不要箭头
- 更明确：保留箭头，但重新做更强的收起语义

---

## 8. 后续建议

如果后面继续迭代，建议按下面顺序推进：

### 第一优先级

- 继续验证 mention 在中文输入法下的稳定性
- 验证多 mention、删除 mention、修改 mention 文本后的行为是否稳定

### 第二优先级

- 统一 `Ask` / `Agent` 两种模式的视觉语言
- 继续收紧垂直节奏，避免出现多层背景壳

### 第三优先级

- 如果业务上真的需要“可编辑 token + 更强对象引用”，再评估迁移到富文本输入底座

也就是：

```text
先做稳
再做美
最后再做重构
```

---

## 9. 给后续 AI 的一句话上下文

如果后续你把这份文档喂给 AI，可以直接这样概括当前状态：

> 这个仓库的 Agent 聊天已经接入自定义 `CopilotChat` input slot，实现了基于 `textarea + mirror` 的轻量 `@mention`。发送时会追加 `SATGPT_MENTION_CONTEXT` metadata block，但界面展示时会被剥离。当前 mention 视觉最终收敛为仅蓝色文字，不做 token 胶囊。Agent 默认是折叠态，点击后展开完整聊天区。当前实现追求稳定和 ROI，不是富文本终版。


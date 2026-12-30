# 2026-04-17 Agent Layer Manager 瘦身与语义统一说明

## 1. 这份文档的目的

这份文档记录 2026-04-17 这一轮对 Agent 右侧控制面板中 `Layer Manager` 的改造，目标有两个：

1. 让它从“带解释的功能卡片”收敛成“纯图层展示/控制列表”。
2. 让 `Layer Manager` 真正接到当前地图渲染状态，而不是一个静态样例壳子。

如果后面你要继续开发这一块，建议先读这份文档，再去看代码。  
因为这轮改动已经把“哪些是图层状态、哪些是业务状态、哪些只是 UI 装饰”做了一次切分。

---

## 2. 这轮改造最终解决了什么

### 2.1 新增了一个真正可用的 `Layer Manager`

它在 `AgentPanel` 中与 `Analysis Layers` 同级，统一收口了四类内容：

1. `Imagery`
2. `Analysis`
3. `Recommended`
4. `Spatial Scopes`

它不是重新造一套图层系统，而是把当前已经存在但分散的状态重新组织了一次。

类比一下：

- 原来像 FPS 游戏里武器、背包、准星、地图开关散落在不同角落
- 现在是把“当前这一局能控制的显示对象”收进一个控制台

这一步的价值不是“看起来更像 ArcGIS”，而是后续你继续做图层树、排序、分组、批量控制时，有了统一入口。

### 2.2 `Spatial Scopes` 从“只显示 active”改成“真正可见图层列表”

原先地图上业务范围图层的渲染逻辑，本质上更偏“当前工作 AOI”，而不是“多个 scope 图层库存”。

修改前逻辑大致是：

```js
const activeLayers = (businessLayers || []).filter((layer) => layer?.is_active);
const visibleLayers = activeLayers.length
  ? activeLayers
  : ((businessLayers || []).length ? [businessLayers[0]] : []);
```

这意味着：

- 如果有 active，只显示 active
- 如果没有 active，退化成显示第一个

这对“分析范围”成立，但对“图层管理”不成立。

修改后变成：

```js
const visibleLayers = (businessLayers || []).filter((layer) => layer?.is_visible !== false);
```

也就是：

- `is_active` 负责业务语义：谁是当前分析范围
- `is_visible` 负责图层语义：谁显示在地图上

这个拆分是本轮最关键的结构变化。

---

## 3. 具体改了哪些文件

### 3.1 `frontend/src/components/AgentPanel.js`

这里是前端 `Layer Manager` 的展示与分组核心。

本轮主要改动：

1. 新增 `layerManager` 折叠 section
2. 新增 `layerManagerGroups` 聚合逻辑
3. 将 `Imagery / Analysis / Recommended / Spatial Scopes` 收敛为统一列表结构
4. 后续根据你的反馈，持续做了瘦身

本轮对 UI 的裁剪顺序如下：

1. 删除顶部说明文案
   - 删除 `Unified visibility control for the current agent map stack.`
2. 删除右上角数量胶囊
3. 删除每项副标题
   - 比如 `Impact tiles will load on demand`
4. 删除 `Focus` 按钮
5. 将 `Spatial Scopes` 的状态标签从 `Visible · Active` 收敛成 `Visible / Hidden`

### 3.2 `frontend/src/components/MapContainer.js`

这里是实际控制 Mapbox 图层显示的地方。

本轮主要改动：

1. 新增 `agentShowBaseImagery` 对基础影像的控制
2. 让 `Spatial Scopes` 真正按 `is_visible` 渲染

所以现在 `Layer Manager` 里的勾选框，不是只改 UI 状态，而是能真的影响地图上的显示结果。

### 3.3 `frontend/src/context/AppContext.js`

这里是状态中枢。

本轮主要改动：

1. 增加 `agentShowBaseImagery`
2. 增加 `toggleBusinessLayerVisibility(layerId)`
3. 保证切换 active / 删除 fallback 时，新的 active layer 自动变为可见

这一步是为了避免出现这种错觉：

- 逻辑上已经切到当前 scope
- 但视觉上它还是隐藏
- 用户会误以为系统坏了

### 3.4 `frontend/src/utils/businessLayerStore.js`

这里给业务范围图层库存补了新字段：

```js
is_visible
```

并且这个字段会持久化到 IndexedDB。

含义是：

- `is_active`：当前分析语义
- `is_visible`：当前显示语义

以后只要你还想继续把 `Spatial Scope` 当成“可管理图层库存”，这个字段就会一直有用。

### 3.5 `frontend/src/components/LocationScopePicker.js`

这里改的是命名规则。

针对 `Search Place` 导入的范围，新增了一个名字裁剪策略：

```js
function buildPlaceScopeLabel(rawLabel) {
  const normalized = String(rawLabel || '').trim();
  if (!normalized) {
    return '';
  }

  const firstSegment = normalized
    .split(/[，,]/)[0]
    ?.trim();

  return firstSegment || normalized;
}
```

作用：

- 对 `place_search` 类型的名称，只取第一个逗号前的部分
- 例如：

```text
Chiang Mai City Municipality, Fa Ham, Mueang Chiang Mai District, Chiang Mai Province, Thailand
```

会变成：

```text
Chiang Mai City Municipality
```

这不是样式截断，而是源头命名策略修改。  
所以后续 `Spatial Scope` 列表、`Layer Manager`、以及依赖这个 label 的展示都会保持一致。

---

## 4. 本轮最终确定下来的 UI 取舍

这一部分很重要，因为它决定你后续开发时不要再把已经刻意删掉的东西绕回来。

### 4.1 被保留的

保留的是图层控制最小闭环：

1. 分组标题
2. checkbox
3. 图层名
4. 状态标签（`Visible / Hidden / Unavailable / Pending / Loading`）

### 4.2 被删除的

以下内容是明确裁掉的，不是“暂时没做”：

1. 顶部介绍文案
2. 计数胶囊
3. 每项副标题
4. 每项 badge
5. `Focus` 按钮
6. `Spatial Scopes` 中带 `Active` 语义的状态文本

### 4.3 删除 `Focus` 的原因

`Focus` 的原始语义是：

1. 把这个 scope 设为当前 active
2. 地图镜头飞到这个范围

这个动作在“空间范围管理器”里是合理的；  
但在“纯图层展示”的 `Layer Manager` 里，它属于越权动作。

所以这轮把它删掉是正确的，不是功能缺失。

---

## 5. 当前 `Layer Manager` 的语义边界

这一节是后续开发最容易混乱的地方。

### 5.1 `Layer Manager` 现在负责什么

它负责：

1. 当前地图中可见/可控对象的展示
2. 这些对象的显示开关
3. 不同来源图层的统一分组

### 5.2 `Layer Manager` 现在不负责什么

它不负责：

1. 选择当前分析 AOI
2. 执行空间定位
3. 编辑空间范围
4. 上传或检索空间对象

这些仍然属于 `Spatial Scope` 管理语义，不属于纯图层管理语义。

换句话说：

```text
Layer Manager = 显示控制台
Spatial Scope = 空间对象仓库
```

两者有关联，但不是一回事。

---

## 6. 你现在看到的状态标签分别是什么意思

为了避免后面再次疑惑，这里统一说明。

### 6.1 `Imagery / Analysis / Recommended`

这些本质上是渲染层，状态比较标准：

- `Visible`：当前显示
- `Hidden`：当前隐藏
- `Unavailable`：当前没有可用 tile 或当前上下文不允许显示
- `Pending`：逻辑上允许显示，但底层数据还没 ready
- `Loading`：当前正在加载中

### 6.2 `Spatial Scopes`

现在也已经对齐成统一语义：

- `Visible`
- `Hidden`

注意：

- `active` 仍然在数据模型里存在
- 但不再写进状态标签

这是刻意为之，因为你要求这里做成“纯图层展示”

---

## 7. 后续开发建议

### 7.1 如果你后面要继续像 ArcGIS 一样发展

建议按这个顺序做，而不是无目标扩展：

1. 图层排序
   - 支持拖拽或上下移动
2. 图层分组折叠记忆
   - 记住每组展开/收起状态
3. 图层透明度
   - 先支持基础影像和推荐 raster
4. 图层图例内联
   - 只对已显示图层展开
5. 图层批量开关
   - 比如分组级别显示/隐藏

这是高 ROI 路径。  
不要一上来就做很重的树状组件或复杂图层目录，否则会重新陷入“功能看起来很多，但交互不顺”的状态。

### 7.2 如果你后面要继续做 `Spatial Scope`

建议保持它和 `Layer Manager` 的职责分离：

- `Spatial Scope` 负责对象获取、激活、删除、上传、搜索
- `Layer Manager` 负责这些对象是否显示

否则你会再次把“业务对象状态”和“地图显示状态”揉回一团。

---

## 8. 这轮改造对应的关键文件索引

- `frontend/src/components/AgentPanel.js`
- `frontend/src/components/AgentPanel.css`
- `frontend/src/components/MapContainer.js`
- `frontend/src/context/AppContext.js`
- `frontend/src/utils/businessLayerStore.js`
- `frontend/src/components/LocationScopePicker.js`

---

## 9. 一句话总结

这轮改造不是单纯“把面板做好看”，而是把 `Layer Manager` 从一个混合了说明、业务动作和显示控制的半成品，收敛成了一个真正能工作、语义更干净的图层控制台。

如果你后面继续开发，记住一句话就够了：

```text
显示归 Layer Manager，业务归 Spatial Scope。
```

# 2026-04-15 Spatial Scope 轻量化重构总结

## 1. 这次改动的本质是什么

这次改动不是简单把 `Analysis Boundary` 改个名字，而是把它的**产品语义**彻底降级了。

修改前：

```text
AOI / Analysis Boundary
= 分析的前置输入
= 一旦变化，就可能触发 Ask / Agent 的分析链路
```

修改后：

```text
Spatial Scope
= 一个统一管理的空间范围对象仓库
= 本质是 GeoJSON Feature 的前端库存
= 用来绘制、上传、检索、预览、@引用
= 不再天然等于“立刻开始分析”
```

这一步非常关键。  
以前的 `selectedAOI` 像“扳机”，一改就可能自动发请求；现在更像“装备栏里当前选中的一件道具”。  
你可以先把它拿在手里、看一眼、@出去，但不代表系统马上开火。

---

## 2. 为什么要这样改

原先的问题，不是 UI 丑，而是**状态语义混乱**：

1. 同一个 `selectedAOI` 同时承担了两个角色
   - 当前选中的空间对象
   - Ask 模式的自动分析输入
2. 结果就是：
   - 你只是画一个边界，系统却以为你要立刻分析
   - 你只是上传一个范围，地图却自动拉起旧图层
   - Agent 和 Ask 两条链路互相串线

这个问题像 FPS 游戏里“左键既是选中，又是开火”。  
短期看省操作，长期看一定混乱。

所以这次重构的核心目标是：

```text
把“边界获取”从“分析触发”里拆出来
```

也就是说，先获得边界，再决定是否分析，而不是把两件事绑死。

---

## 3. 当前 Spatial Scope 的统一定义

现在 `Spatial Scope` 已经是一个统一库存，所有可被 Agent 引用的边界都进这里。

### 3.1 三种边界来源

当前支持三种来源：

1. `draw`
   - 地图上手绘 polygon
2. `upload`
   - 上传 `.geojson` / `.json` / `.zip`
3. `place_search`
   - 输入地名后，通过 Nominatim 搜索候选边界并导入

这些来源最终都会被统一转成：

```text
businessLayers[] 中的一条 record
```

每条 record 至少包含：

```json
{
  "id": "scope-id",
  "label": "scope label",
  "source": "draw | upload | place_search",
  "geojson": { "type": "Feature", "...": "..." },
  "bounds": { "west": 0, "south": 0, "east": 0, "north": 0 },
  "is_active": true
}
```

### 3.2 为什么叫 Business Layer

`businessLayers` 这个名字在这次重构里没有大改，是为了控制改动面。  
但现在它的真实语义已经变成：

```text
空间范围对象库存
```

后续你如果做 `@scope`、`@layer`、范围复用、范围版本管理，优先都应该站在这层上做，而不是再直接绕回 `selectedAOI`。

---

## 4. 当前的整体数据流

### 4.1 边界进入库存的路径

```mermaid
flowchart LR
  A["Draw Polygon"] --> D["registerBusinessLayerFromAoi"]
  B["Upload GeoJSON / ZIP"] --> D
  C["Search Place Candidate"] --> D
  D --> E["businessLayers"]
  E --> F["Spatial Scope UI"]
  E --> G["@mention candidates"]
  E --> H["IndexedDB persistence"]
```

### 4.2 当前地图显示逻辑

现在地图不会把所有库存里的范围全画出来，而是：

```text
只显示当前 active 的 Spatial Scope
```

这一步很重要，因为它把库存管理和地图聚焦统一了：

- 右侧点哪个 scope
- 地图就只显示哪个 scope
- 其他 scope 仍然保存在库存里，供后续 @ 使用

这就像“背包里可以有很多件装备，但当前屏幕上只显示你手上拿着的那件”。

---

## 5. 这次具体改了什么

## 5.1 Ask / Agent 的边界语义解耦

### 修改前

```text
selectedAOI 变化
-> Ask useMapData 自动请求
-> MapContainer 自动渲染 ask 图层
```

### 修改后

```text
Agent 模式下：
selectedAOI / Spatial Scope 变化
-> 不会触发 Ask 图层请求

Ask 模式下：
只有 fishnet 网格点击产生的 AOI
-> 才允许自动触发 Ask 图层加载

draw / upload / place_search
-> 仅作为边界对象，不自动触发分析
```

这部分主要是为了保留原有“点击网格块加载”的逻辑，同时把新边界工具从自动分析链里拆出来。

---

## 5.2 Spatial Scope 管理器成型

现在右侧 `Spatial Scope` 已经不是简单展示，而是一个轻量管理器。

当前支持：

1. `Search Place`
2. `Upload Scope`
3. 点击列表项激活当前范围
4. 地图自动定位到当前范围
5. 删除范围
6. 只显示当前 active 范围

### 修改前

```text
scope 更像标签列表
```

### 修改后

```text
scope 更像对象管理器
```

你后面如果要做 `@图层`，这一步就是地基。

---

## 5.3 三种边界来源统一进库存

### 手绘

- 保留 Mapbox Draw
- 只保留 `polygon + trash`
- 双击完成后不再直接保存，而是应用内确认
- 保存后转成正式 business layer record
- 清理 Draw 临时图层，避免残影

### 上传

- 上传入口已从聊天框底部迁到 `Spatial Scope`
- 现在和 `Search Place` 组成等宽双按钮工具栏
- 上传后会：
  - 解析 GeoJSON / ZIP
  - 生成统一 AOI
  - 写入 `businessLayers`
  - 自动定位到该边界

### 地点搜索

- 输入地名
- 后端走 Nominatim 搜索候选
- 支持预览候选边界
- 勾选后导入 `Spatial Scope`
- UI 已改为右上角浮卡，不阻塞地图操作

---

## 6. 这次修掉的几个顽固交互问题

## 6.1 点击条目乱跳

### 根因

不是单纯没滚动条，而是：

```text
点击条目
-> setSelectedAOI
-> AppContext 因 selectedAOI 改变重新从 IndexedDB 读取 businessLayers
-> listBusinessLayerRecords 又按 active 优先排序
-> 列表视觉跳到第一个
```

### 处理方式

1. 去掉 `selectedAOI` 触发的列表重载
2. 存储层引入 `sort_index`
3. 列表顺序改成稳定顺序优先，而不是 active 优先

结果：

```text
点击只切激活态，不再重排整个列表
```

---

## 6.2 删除要点两次

### 根因

第一次点删除时，实际上常常先触发“激活态变化 + 重排回流”，导致你视觉上像没删掉。

### 处理方式

1. 删除前先处理 `selectedAOI` 回退
2. 再删库存
3. 列表不再因 active 重排

结果：

```text
现在删除是一次动作，不再像“第一次只是跳一下”
```

---

## 6.3 列表越多越被压扁

### 根因

`spatial-scope-list` 是纵向 flex 容器，条目默认可收缩，容器高度不够时先压卡片高度，而不是先滚动。

### 处理方式

1. 给条目加 `flex: 0 0 auto`
2. 给条目加 `min-height`
3. 给列表加 `max-height + overflow-y: auto`

结果：

```text
条目高度稳定
超出走滚动
```

---

## 7. 当前关键文件及职责

## 前端

### `frontend/src/context/AppContext.js`

职责：

- 全局 AOI / Spatial Scope 状态中心
- `businessLayers` 的注册、激活、删除、持久化
- `fitAoiBoundsOnMap` 统一地图定位

它现在是这次重构的“总中控”。

### `frontend/src/utils/businessLayerStore.js`

职责：

- IndexedDB 持久化
- `businessLayers` 记录结构转换
- 统一空间对象来源识别

这层现在已经接近“本地 scope 仓库”。

### `frontend/src/components/AgentPanel.js`

职责：

- `Spatial Scope` 管理 UI
- `Search Place` / `Upload Scope` 工具入口
- scope 列表的激活与删除

### `frontend/src/components/AoiUploadPanel.js`

职责：

- 解析上传文件
- 生成 AOI
- 写入 `businessLayers`
- 上传后自动飞到边界位置

### `frontend/src/components/LocationScopePicker.js`

职责：

- 地名检索浮卡
- 预览候选边界
- 选中并导入 `Spatial Scope`

### `frontend/src/components/MapContainer.js`

职责：

- Draw 工具
- active scope 的地图渲染
- Draw 临时图层与正式 scope 图层的切换

## 后端

### `agent/flood_aoi.py`

职责：

- 地名解析与地点候选边界搜索
- 当前地点搜索逻辑放在这里，而不是直接塞进 `flood_agent.py`

### `agent/server.py`

职责：

- 暴露地点搜索接口 `/api/location-search`

---

## 8. 当前交互规则（给后续开发者的“不要踩坑”说明）

### 规则 1：Spatial Scope 不等于分析触发器

后续开发时，不要再默认写成：

```text
selectedAOI 一变 -> 自动开始分析
```

正确思路应该是：

```text
先有 scope
再由用户动作或 agent 明确决定是否分析
```

### 规则 2：后续 `@scope` 优先基于 `businessLayers`

不要绕过库存，直接拿 `selectedAOI` 拼上下文。  
因为 `selectedAOI` 是“当前选中项”，而 `businessLayers` 才是“完整库存”。

### 规则 3：列表顺序是稳定资产，不要再偷偷按 active 排序

一旦恢复成“active 优先”，你会再次得到：

- 点击乱跳
- 删除假失效
- 用户以为系统抽风

### 规则 4：地图显示只显示当前 active scope

不要把所有库存里的 scope 一起画出来，否则右侧管理语义会失真，用户会以为“选中”和“显示”不是同一回事。

---

## 9. 当前仍然保留的旧逻辑

### 保留项：Ask 模式点击网格块加载

这个逻辑没有删，仍然保留。

原因：

- 这是你明确要求保留的旧 Ask 主链
- 目前只有 `fishnet` 来源允许 Ask 自动加载

所以现在系统是：

```text
网格点击
= 旧 Ask 主动加载入口

draw / upload / place_search
= 新 Spatial Scope 获取入口
= 默认不自动触发分析
```

这两条线目前是并存的。

---

## 10. 后续开发建议（ROI 最高的顺序）

如果你后面继续推进，我建议优先级如下：

### 第一优先级：把 `@scope` 完全建立在 `businessLayers` 上

目标：

```text
@某个 scope
-> 只引用库存里的对象
-> 不依赖隐式 selectedAOI 猜测
```

这是后续 Agent 简化的核心。

### 第二优先级：把 `source` 显示改成更友好的 badge

比如：

- `Draw`
- `Upload`
- `Place Search`

而不是直接显示底层 source 字符串。

### 第三优先级：真正拆分 Ask 分析输入和当前选中 scope

现在虽然已经通过“模式闸门”把行为控制住了，但从架构纯度看，后续仍然值得把：

```text
selectedAOI
```

拆成更明确的两个概念，例如：

```text
currentSpatialScope
askAnalysisAoi
```

这一步不是当下必须，但长期看会更干净。

---

## 11. 一句话总结

这次重构完成后，`Spatial Scope` 已经从“分析边界面板”变成了“统一空间范围对象仓库”：

```text
Draw / Upload / Place Search
-> 统一进入 businessLayers
-> 右侧集中管理
-> 地图只显示当前 active
-> Agent 后续可直接基于这层做 @scope
```

如果要用一句最直观的话概括这次改动：

**边界不再是分析的扳机，而是可管理、可复用、可引用的空间对象。**

# 原始 SatGPT 功能与前端能力基线清单

## 1. 文档目的

这份文档只描述 **重构前、原始版 `WeiXie-NNU/SatGPT-app`** 的功能基线，不评价你当前重构后的实现状态。

用途很直接：

1. 给原始版能力做一份可核查的“地面真值”。
2. 把原始前端用户实际能用到的功能列成表格。
3. 方便你后面逐项检查：现在这版到底补齐了哪些、缺了哪些。

你可以把这份文档理解成“原始版产品验收单”，不是设计稿，也不是重构说明。

---

## 2. 原始版 SatGPT 的本质

原始 SatGPT 不是“让大模型直接识别洪水”，而是一个三段式系统：

```text
自然语言事件描述
  -> ChatGPT 解析时间/国家
  -> 用户选网格 AOI
  -> Google Earth Engine 计算图层
  -> Mapbox 前端叠加显示
```

更准确地说，它是一个：

**洪灾事件自然语言入口 + GEE 图层计算 + WebGIS 交互展示 + GEE 代码导出**

的原型系统。

---

## 3. 原始版核心功能

### 3.1 自然语言洪灾问答

用户输入类似：

- `Tell me about the 2010 Bangkok floods`
- `How big was the flood in North India in 2020?`

后端 `/chatGPT` 会调用 OpenAI，把文本解析成结构化 JSON，核心字段包括：

- `start_date`
- `end_date`
- `CountryCode`
- `Content`

这里的大模型职责不是“算遥感”，而是做 **事件解析器**。

### 3.2 Single Inundation Event

原始界面文案叫 `Single Inundation Event`。  
更精确的定义应当是：

**围绕一次洪灾事件描述，在选定 AOI 上展示历史永久水体和洪泛水体证据。**

其底层不是单次 Sentinel 事件分割，而是基于 `JRC/GSW YearlyHistory` 的年度水体类别统计：

- `waterClass == 3` -> Permanent Water
- `waterClass == 2` -> Inundated Area / Temporary Water

### 3.3 Inundation Hotspot

原始界面文案叫 `Inundation Hotspot`。  
更精确的定义应当是：

**在多年时间窗内统计反复出现的淹没频率热点。**

它不是看某一次事件，而是统计“这块地方在多少年里反复出现临时水体”。

实现思路：

- 用 `JRC/GSW1_4/YearlyHistory`
- 统计 `waterClass == 2` 的年频率
- 剔除永久水体
- 用分级颜色表达洪泛频率

### 3.4 Unsupervised Classification

原始后端和帮助文档里保留过 `Unsupervised Classification` 路线，但在原始最终主界面中已经被注释掉，不是稳定主流程。

底层路线是：

- `LANDSAT/LE07/C01/T1_SR`
- 计算 `NDWI`
- `wekaKMeans(3)` 聚类

这更像实验型功能，不是产品主线。

### 3.5 辅助暴露与背景图层

除主图层外，原始版还支持以下辅助图层：

- `LCLU`
- `Population Density`
- `Soil Texture`
- `Healthcare Access`

这些图层的作用不是识别洪水，而是给洪灾结果增加“暴露背景”和“环境解释”。

### 3.6 3D 与可视化增强

原始版支持：

- 3D terrain
- 3D buildings
- 图层透明度调整
- 图例显示

这部分是前端展示增强，不参与洪灾计算本身。

### 3.7 GEE 代码导出

原始版支持把当前分析参数拼成一段 Earth Engine JavaScript，供用户下载。

这个功能的价值很高，因为它把“看结果”推进到“拿代码继续分析”。

---

## 4. 原始版整体技术路线

### 4.1 后端

- `Flask`
- `Earth Engine Python API`
- `OpenAI ChatCompletion`
- `ReportLab` 用于 PDF 生成

后端核心接口：

- `/get_default`
- `/get_historical_map`
- `/get_unsupervised_map`
- `/get_flood_hotspot_map`
- `/chatGPT`
- `/get_script`
- `/get_pdf`

### 4.2 前端

- `templates/index.html`
- `static/script.js`
- `static/main.css`
- `Mapbox GL JS`
- `jQuery + Bootstrap`

前端本质上是传统模板页，不是组件化 SPA。

### 4.3 数据流

```text
Prompt 输入
  -> /chatGPT
  -> 返回 start_date / end_date / CountryCode / Content
  -> 根据 CountryCode 缩放地图
  -> 用户点击鱼网格
  -> /get_historical_map 或 /get_flood_hotspot_map
  -> Earth Engine 返回 tile URL
  -> Mapbox 加载 raster layer
```

---

## 5. 原始前端可用功能表

下面这张表只列 **原始版前端用户能直接看到、直接点击、直接操作** 的能力。

| ID | 功能名称 | 原始前端入口 | 用户操作 | 原始行为说明 | 后端/数据依赖 | 当前核查 |
| --- | --- | --- | --- | --- | --- | --- |
| F01 | 欢迎弹窗 | 首屏加载 | 打开页面即出现 | 展示 SatGPT 的 POC 定位说明 | 前端静态弹窗 | `[ ]` |
| F02 | Prompt 输入框 | 右侧 Chat 区 | 输入自然语言洪灾描述 | 发送 prompt，触发事件解析 | `/chatGPT` | `[ ]` |
| F03 | Prompt 示例建议 | 输入框上方建议列表 | 点击示例 prompt | 自动填入输入框 | 前端静态建议 | `[ ]` |
| F04 | 结果文本面板 | Result 区域 | 查看 / 收起 / 刷新 | 展示 LLM 返回的事件描述文本 | `/chatGPT` 返回 `Content` | `[ ]` |
| F05 | 国家缩放定位 | Prompt 提交后 | 无需额外操作 | 根据 `CountryCode` 自动 zoom 到国家范围 | `countries.json` + `/chatGPT` | `[ ]` |
| F06 | 鱼网格可视化 | 地图主视图 | 查看网格 | 在地图上显示预定义 fishnet | `HFMT_Fishnet_3_FeaturesToJSO.geojson` | `[ ]` |
| F07 | 网格点击选区 | 地图主视图 | 点击某个 grid cell | 把该格作为分析 AOI，并触发图层加载 | Fishnet + GEE 接口 | `[ ]` |
| F08 | Single Inundation Event 模式切换 | Layer Control | 勾选 `Single Inundation Event` | 切换到单事件洪泛分析模式 | 前端状态切换 | `[ ]` |
| F09 | Inundation Hotspot 模式切换 | Layer Control | 勾选 `Inundation Hotspot` | 切换到热点分析模式 | 前端状态切换 | `[ ]` |
| F10 | Hotspot 年限滑条 | Layer Control | 拖动 5-25 年 | 控制 hotspot 统计时间窗长度 | `year_from/year_count` | `[ ]` |
| F11 | 历史洪泛图层加载 | 选中单事件模式后点击网格 | 查看地图图层 | 加载 Inundated Area 与 Permanent Water | `/get_historical_map` | `[ ]` |
| F12 | Hotspot 图层加载 | 选中热点模式后点击网格 | 查看地图图层 | 加载 hotspot 频率与 permanent water | `/get_flood_hotspot_map` | `[ ]` |
| F13 | Permanent Water 图层开关 | Layers 面板 | 勾选/取消 | 控制永久水体图层显示 | GEE 返回 water tile | `[ ]` |
| F14 | Inundated Area 图层开关 | Layers 面板 | 勾选/取消 | 控制洪泛图层显示 | GEE 返回 flood tile | `[ ]` |
| F15 | LCLU 图层开关 | Layers 面板 | 勾选/取消 | 控制土地覆盖图层显示 | ESA WorldCover | `[ ]` |
| F16 | Population Density 图层开关 | Layers 面板 | 勾选/取消 | 控制人口密度图层显示 | GPWv4 | `[ ]` |
| F17 | Soil Texture 图层开关 | Layers 面板 | 勾选/取消 | 控制土壤质地图层显示 | OpenLandMap | `[ ]` |
| F18 | Healthcare Access 图层开关 | Layers 面板 | 勾选/取消 | 控制医疗可达性图层显示 | Oxford MAP | `[ ]` |
| F19 | 图层透明度下拉选择 | Transparency 区域 | 选择一个已启用图层 | 指定调透明度的对象 | 前端图层状态 | `[ ]` |
| F20 | 图层透明度滑条 | Transparency 区域 | 拖动滑条 | 修改指定图层 opacity | Mapbox raster opacity | `[ ]` |
| F21 | 重置全部透明度 | Transparency 区域 | 点击 Reset | 所有图层透明度恢复默认 | 前端状态重置 | `[ ]` |
| F22 | 图例显示 | Legend 区域 | 查看图例 | 显示 Permanent Water / Inundated Area 图例 | 前端静态 legend | `[ ]` |
| F23 | Hotspot 色带图例 | Hotspot 模式下 | 查看色带 | 显示不同淹没频率区间 | 前端静态 legend | `[ ]` |
| F24 | LCLU 图例 | LCLU 打开后 | 查看图例 | 显示土地覆盖类别颜色 | 前端静态 legend | `[ ]` |
| F25 | Population Density 图例 | Population 打开后 | 查看图例 | 显示人口密度渐变 | 前端静态 legend | `[ ]` |
| F26 | Soil Texture 图例 | Soil Texture 打开后 | 查看图例 | 显示 USDA 土壤质地分类色表 | 前端静态 legend | `[ ]` |
| F27 | Healthcare Access 图例 | Healthcare 打开后 | 查看图例 | 显示医疗可达性梯度 | 前端静态 legend | `[ ]` |
| F28 | 下载 GEE 代码 | 底部按钮 `DOWNLOAD GEE CODE` | 点击下载 | 导出当前分析对应的 GEE JavaScript | 前端拼接代码 / 或 `/get_script` 相关流程 | `[ ]` |
| F29 | 3D 地形切换 | Layer Control | 打开 3D 开关 | 启用 terrain 模式 | Mapbox DEM | `[ ]` |
| F30 | 3D 建筑切换 | Layer Control | 打开 Buildings 开关 | 启用城市建筑挤出显示 | Mapbox building layer | `[ ]` |
| F31 | Contact Us 弹窗 | 底部页脚按钮 | 点击 | 展示联系信息 | 前端静态弹窗 | `[ ]` |
| F32 | Help 弹窗 | 底部页脚按钮 | 点击 | 展示用户指南与下载入口 | `help.html` + PDF 资源 | `[ ]` |

---

## 6. 原始前端中的“存在但不算稳定主功能”的项目

这些能力在原始代码里出现过，但不建议你当成必须完全对齐的主清单。

| 项目 | 原始状态 | 说明 |
| --- | --- | --- |
| Unsupervised Classification | 后端与帮助文档里存在，但主界面入口被注释 | 更像实验功能，不是稳定主线 |
| `/get_script` + `/get_pdf` | 后端保留 | 但主前端下载按钮更多是直接前端拼 GEE JS，不一定走完整 PDF 流程 |
| Google Maps 相关遗留 | 配置中仍有 `GOOGLE_MAPS_API_KEY` | 实际主地图已经是 Mapbox 路线 |

---

## 7. 你后面核查时的建议顺序

不要从“所有文件都扫一遍”开始，那是典型低 ROI 工作。  
建议按下面顺序查：

1. 先查 `F08-F12`
   也就是三个分析模式与两条主图层链路，这是主干。
2. 再查 `F13-F21`
   这是图层控制与透明度，属于核心交互。
3. 再查 `F28-F30`
   这是导出与 3D，属于高感知但次主线功能。
4. 最后查弹窗、帮助、联系页
   这些是完整性功能，不是分析主干。

如果你一上来就散着查，很容易又掉进“无目标的开放式焦虑”。

---

## 8. 一句话总结

原始 SatGPT 的前端主价值，不是 UI 花哨，而是把下面这条链路打通了：

**自然语言描述洪灾 -> 解析时空条件 -> 点选 AOI -> 返回 GEE 洪水图层 -> 多图层联动展示**

你后面检查当前实现时，就拿这份清单逐项打勾，不要凭印象判断。

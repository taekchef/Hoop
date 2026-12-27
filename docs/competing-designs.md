# Hoop 12 强竞品 UI 设计同屏对比总览（PR #22 – #33）

本文档汇总了 Hoop 桌面浮窗「多方案视觉竞争」的全部 12 路竞品设计方案（PR #22 – #33），并提供基于统一皮肤注册表与 `/gallery` 画廊的本地同屏对比与实机切换指南。

---

## 一、本地同屏对比与实机皮肤切换

### 1. 打开本地同屏对比画廊（`/gallery`）

```bash
# 通过 CLI 一键启动并打开 /gallery 同屏画廊
node ./bin/hoop.mjs overlay --gallery

# 或先启动服务后在浏览器访问 http://127.0.0.1:4317/gallery
npm start
```

在 `/gallery` 页面中，顶部共享状态工具栏支持：
- **状态同步切换**：`实时 (live SSE)`、`待机 (idle)`、`检查中 (thinking)`、`引导 (setup)`、`方向差异 (drift)`、`偏离输入 (drift-input)`、`已解决 (resolved)`。
- **实时交互皮肤对比区**：自动加载 `public/skins/*` 注册的所有可交互皮肤（默认内置 `default`、`c1-op1`、`h-oscilloscope`、`f3-swiss`），支持紧凑/展开切换、明暗桌面壁纸切换，以及直接点击「打开实机 ↗」。
- **12 强竞品实机对比矩阵区**：随顶部状态栏同步切换 12 路 PR（#22–#33）对应状态的 2× Retina 实拍截图；缺失某态时自动回退至最近态并清晰标注，离线加载失败时显示降级卡片。

### 2. 直接启动指定流派实机浮窗（`/?skin=<id>`）

```bash
# 直接打开精密桌面仪器（OP-1 阳极铝）
node ./bin/hoop.mjs overlay --skin c1-op1

# 直接打开黑曜石矢量示波 HUD
node ./bin/hoop.mjs overlay --skin h-oscilloscope

# 直接打开瑞士排版极简标尺
node ./bin/hoop.mjs overlay --skin f3-swiss
```

缺失或非法 `?skin=` 参数会自动平滑回退到 `default` 默认流派。在 macOS 原生伴随窗中，可通过顶部菜单栏「皮肤流派」子菜单或「设置 → 外观流派」实时切换并持久化到 `NSUserDefaults`（`HoopSelectedSkin`）。

### 3. 新增自定义流派皮肤（零核心代码修改）

在 `public/skins/<school-id>/` 下新增以下文件即可被 `GET /api/skins`、`/?skin=<school-id>` 和 `/gallery` 自动发现：
- `manifest.json`：声明 `id`、`name`、`school`、`summary`、`css`、可选 `renderer`、`compactSize`、`expandedWidth`、`nativeGlass`。
- `skin.css`：流派样式表（建议以 `.skin-<school-id>` 作为作用域前缀，确保在 `/gallery` 中完全隔离）。
- `renderer.js`（可选）：导出 `mount({ container, controller, manifest, preview })`，渲染异常会被自动捕获并安全回退至默认皮肤。

---

## 二、12 路竞品方案速览表

| 代号 | 方案名称 | PR | 风格流派 | 建议尺寸（紧凑 → 展开） | 核心美学与交互特性 |
| --- | --- | --- | --- | --- | --- |
| **D1** | 谐波声浪浮标 | [PR #22](https://github.com/taekchef/Hoop/pull/22) | Organic · Harmonic Wave | `272×60 → 388px` | 声波谐振浮标表达对齐与分歧，偏离时波峰分裂并浮出柔和玻璃决策卡 |
| **C1** | 精密桌面仪器（OP-1 阳极铝） | [PR #23](https://github.com/taekchef/Hoop/pull/23) | Anodized · OLED | `284×64 → 392px` | OP-1 阳极铝机身 + 高对比深色 OLED 视窗 + 机械微动键帽（已内置 `c1-op1`） |
| **A2** | 磁力双弧张力桥 | [PR #24](https://github.com/taekchef/Hoop/pull/24) | Optical · Magnetic Arc | `268×60 → 388px` | 人类意图弧与助手轨迹弧的磁力张力桥呈现偏离角度，强调空间对称与光学质感 |
| **B3** | 单行横向抽屉 | [PR #25](https://github.com/taekchef/Hoop/pull/25) | Compact · Pill Drawer | `260×44 → 396px` | 极低纵向占用的胶囊条，冲突时横向平滑展开，最大限度不遮挡代码编辑区 |
| **D3** | 无框极光丝带 | [PR #26](https://github.com/taekchef/Hoop/pull/26) | Ambient · Aurora Ribbon | `276×52 → 388px` | 去边框化轻盈极光丝带，常规静默近乎隐形，偏离时微光流带唤起注意 |
| **B1** | 极薄硬件灵动岛 | [PR #27](https://github.com/taekchef/Hoop/pull/27) | Hardware · Dynamic Island | `264×46 → 392px` | 纯黑硬件级灵动岛胶囊，顶栏安静驻留，触发方向差异时弹性展宽 |
| **C3** | 精密桌面仪器（航电罗盘） | [PR #28](https://github.com/taekchef/Hoop/pull/28) | Avionics · Heading Compass | `288×64 → 396px` | 航空电子航向仪与刻度罗盘隐喻，将偏离具象为航向角偏差与仪表读数 |
| **H** | IDE 矢量示波 HUD | [PR #29](https://github.com/taekchef/Hoop/pull/29) | Obsidian · Vector Scope | `292×62 → 396px` | 深色 IDE 黑曜石示波器，用矢量波形脉冲实时映射对齐与偏离（已内置 `h-oscilloscope`） |
| **A3** | 日蚀光晕干涉仪 | [PR #30](https://github.com/taekchef/Hoop/pull/30) | Celestial · Eclipse Corona | `268×60 → 388px` | 日蚀光晕与光学干涉环表现方向重合度，静默时暗环收敛，偏离时日冕偏移 |
| **G1** | 液态水银空间微雕 | [PR #31](https://github.com/taekchef/Hoop/pull/31) | Spatial · Liquid Mercury | `272×60 → 392px` | 液态水银球在分歧时刻发生有丝分裂（Mitosis）形态演化，高辨识度空间质感 |
| **E1** | Apple 原生灵动翼 | [PR #32](https://github.com/taekchef/Hoop/pull/32) | macOS · Native Notch Wing | `268×54 → 384px` | 贴合 macOS 顶部刘海与 Liquid Glass 语言的原生灵动翼，无缝融入系统菜单栏 |
| **F3** | 瑞士排版极简标尺 | [PR #33](https://github.com/taekchef/Hoop/pull/33) | Swiss · Editorial Ruler | `276×58 → 384px` | 国际主义平面排版与 Dieter Rams 标尺栅格，零装饰直达决策（已内置 `f3-swiss`） |

---

## 三、核心状态 2× Retina 同屏对比矩阵

### 1. 待机 / 对齐状态（`idle`）

| D1 · 谐波声浪浮标 ([PR #22](https://github.com/taekchef/Hoop/pull/22)) | C1 · OP-1 阳极铝 ([PR #23](https://github.com/taekchef/Hoop/pull/23)) | A2 · 磁力双弧张力桥 ([PR #24](https://github.com/taekchef/Hoop/pull/24)) | B3 · 单行横向抽屉 ([PR #25](https://github.com/taekchef/Hoop/pull/25)) |
| :---: | :---: | :---: | :---: |
| ![D1 idle](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/855ac503-3c74-4e1d-90e3-9d1bb5030ee9/idle.png?raw=true) | ![C1 idle](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/730c96ca-e872-4646-b0b6-b9d3f8ca332d/c1-idle.png?raw=true) | ![A2 idle](https://raw.githubusercontent.com/taekchef/Hoop/stitch/stream-a2-magnetic-dual-arc-hud-jm0-4f47e587-2990-4d2d-98e1-ba922ca0c117/docs/previews/stream-a2/01-idle.png) | ![B3 idle](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/fc7be944-1ff9-436a-b098-62860c2d9158/idle.png?raw=true) |

| D3 · 无框极光丝带 ([PR #26](https://github.com/taekchef/Hoop/pull/26)) | B1 · 极薄硬件灵动岛 ([PR #27](https://github.com/taekchef/Hoop/pull/27)) | C3 · 航电罗盘 ([PR #28](https://github.com/taekchef/Hoop/pull/28)) | H · IDE 矢量示波 ([PR #29](https://github.com/taekchef/Hoop/pull/29)) |
| :---: | :---: | :---: | :---: |
| ![D3 idle](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/195ece4c-a794-4237-9902-5b2666d90b29/idle.png?raw=true) | ![B1 idle](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/d3ff0503-e4c2-475f-9f9a-b061b2be9a90/idle.png?raw=true) | ![C3 idle](https://raw.githubusercontent.com/taekchef/Hoop/stitch/feat/stream-c3-avionics-compass-jm0-b9a2ef0a-8f3f-4c47-9a5d-3912881e8462/docs/screenshots/stream-c3/01-idle.png) | ![H idle](https://raw.githubusercontent.com/taekchef/Hoop/stitch/stream-h-ide-oscilloscope-hud-jm0-219f920f-abf8-4f14-90a3-538504068769/docs/screenshots/stream-h/01-idle.png) |

| A3 · 日蚀光晕干涉仪 ([PR #30](https://github.com/taekchef/Hoop/pull/30)) | G1 · 液态水银微雕 ([PR #31](https://github.com/taekchef/Hoop/pull/31)) | E1 · Apple 原生灵动翼 ([PR #32](https://github.com/taekchef/Hoop/pull/32)) | F3 · 瑞士排版标尺 ([PR #33](https://github.com/taekchef/Hoop/pull/33)) |
| :---: | :---: | :---: | :---: |
| ![A3 idle](https://raw.githubusercontent.com/taekchef/Hoop/stitch/feat/stream-a3-eclipse-corona-hud-jm0-f057335f-2403-480e-8f4e-6cdad7007873/docs/previews/stream-a3/01-idle.png) | ![G1 idle](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/a91c4baf-a141-4d02-baf6-e40fcc258614/01-idle.png?raw=true) | ![E1 idle](https://raw.githubusercontent.com/taekchef/Hoop/stitch/stream-e-apple-native-notch-jm0-1215df16-2903-4350-87e0-a5bda8b4bf8b/docs/screenshots/stream-e/idle.png) | ![F3 idle](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/cb828268-62e3-421e-9486-a79fd413f70e/01-idle.png?raw=true) |

---

### 2. 方向偏离决策态（`drift`）

| D1 · 谐波声浪浮标 ([PR #22](https://github.com/taekchef/Hoop/pull/22)) | C1 · OP-1 阳极铝 ([PR #23](https://github.com/taekchef/Hoop/pull/23)) | A2 · 磁力双弧张力桥 ([PR #24](https://github.com/taekchef/Hoop/pull/24)) | B3 · 单行横向抽屉 ([PR #25](https://github.com/taekchef/Hoop/pull/25)) |
| :---: | :---: | :---: | :---: |
| ![D1 drift](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/855ac503-3c74-4e1d-90e3-9d1bb5030ee9/drift.png?raw=true) | ![C1 drift](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/730c96ca-e872-4646-b0b6-b9d3f8ca332d/c1-drift.png?raw=true) | ![A2 drift](https://raw.githubusercontent.com/taekchef/Hoop/stitch/stream-a2-magnetic-dual-arc-hud-jm0-4f47e587-2990-4d2d-98e1-ba922ca0c117/docs/previews/stream-a2/03-drift.png) | ![B3 drift](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/fc7be944-1ff9-436a-b098-62860c2d9158/drift.png?raw=true) |

| D3 · 无框极光丝带 ([PR #26](https://github.com/taekchef/Hoop/pull/26)) | B1 · 极薄硬件灵动岛 ([PR #27](https://github.com/taekchef/Hoop/pull/27)) | C3 · 航电罗盘 ([PR #28](https://github.com/taekchef/Hoop/pull/28)) | H · IDE 矢量示波 ([PR #29](https://github.com/taekchef/Hoop/pull/29)) |
| :---: | :---: | :---: | :---: |
| ![D3 drift](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/195ece4c-a794-4237-9902-5b2666d90b29/drift.png?raw=true) | ![B1 drift](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/d3ff0503-e4c2-475f-9f9a-b061b2be9a90/drift.png?raw=true) | ![C3 drift](https://raw.githubusercontent.com/taekchef/Hoop/stitch/feat/stream-c3-avionics-compass-jm0-b9a2ef0a-8f3f-4c47-9a5d-3912881e8462/docs/screenshots/stream-c3/03-drift.png) | ![H drift](https://raw.githubusercontent.com/taekchef/Hoop/stitch/stream-h-ide-oscilloscope-hud-jm0-219f920f-abf8-4f14-90a3-538504068769/docs/screenshots/stream-h/03-drift.png) |

| A3 · 日蚀光晕干涉仪 ([PR #30](https://github.com/taekchef/Hoop/pull/30)) | G1 · 液态水银微雕 ([PR #31](https://github.com/taekchef/Hoop/pull/31)) | E1 · Apple 原生灵动翼 ([PR #32](https://github.com/taekchef/Hoop/pull/32)) | F3 · 瑞士排版标尺 ([PR #33](https://github.com/taekchef/Hoop/pull/33)) |
| :---: | :---: | :---: | :---: |
| ![A3 drift](https://raw.githubusercontent.com/taekchef/Hoop/stitch/feat/stream-a3-eclipse-corona-hud-jm0-f057335f-2403-480e-8f4e-6cdad7007873/docs/previews/stream-a3/03-drift.png) | ![G1 drift](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/a91c4baf-a141-4d02-baf6-e40fcc258614/03-drift-mitosis.png?raw=true) | ![E1 drift](https://raw.githubusercontent.com/taekchef/Hoop/stitch/stream-e-apple-native-notch-jm0-1215df16-2903-4350-87e0-a5bda8b4bf8b/docs/screenshots/stream-e/drift.png) | ![F3 drift](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/cb828268-62e3-421e-9486-a79fd413f70e/04-drift.png?raw=true) |

---

### 3. 偏离补充输入态（`drift-input`）

| D1 · 谐波声浪浮标 ([PR #22](https://github.com/taekchef/Hoop/pull/22)) | C1 · OP-1 阳极铝 ([PR #23](https://github.com/taekchef/Hoop/pull/23)) | A2 · 磁力双弧张力桥 ([PR #24](https://github.com/taekchef/Hoop/pull/24)) | B3 · 单行横向抽屉 ([PR #25](https://github.com/taekchef/Hoop/pull/25)) |
| :---: | :---: | :---: | :---: |
| ![D1 drift-input](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/855ac503-3c74-4e1d-90e3-9d1bb5030ee9/drift-input.png?raw=true) | ![C1 drift-input](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/730c96ca-e872-4646-b0b6-b9d3f8ca332d/c1-drift-input.png?raw=true) | ![A2 drift-input](https://raw.githubusercontent.com/taekchef/Hoop/stitch/stream-a2-magnetic-dual-arc-hud-jm0-4f47e587-2990-4d2d-98e1-ba922ca0c117/docs/previews/stream-a2/04-drift-input.png) | ![B3 drift-input](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/fc7be944-1ff9-436a-b098-62860c2d9158/input.png?raw=true) |

| D3 · 无框极光丝带 ([PR #26](https://github.com/taekchef/Hoop/pull/26)) | B1 · 极薄硬件灵动岛 ([PR #27](https://github.com/taekchef/Hoop/pull/27)) | C3 · 航电罗盘 ([PR #28](https://github.com/taekchef/Hoop/pull/28)) | H · IDE 矢量示波 ([PR #29](https://github.com/taekchef/Hoop/pull/29)) |
| :---: | :---: | :---: | :---: |
| ![D3 drift-input](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/195ece4c-a794-4237-9902-5b2666d90b29/drift-input.png?raw=true) | ![B1 drift-input](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/d3ff0503-e4c2-475f-9f9a-b061b2be9a90/input.png?raw=true) | ![C3 drift-input](https://raw.githubusercontent.com/taekchef/Hoop/stitch/feat/stream-c3-avionics-compass-jm0-b9a2ef0a-8f3f-4c47-9a5d-3912881e8462/docs/screenshots/stream-c3/04-drift-input.png) | ![H drift-input](https://raw.githubusercontent.com/taekchef/Hoop/stitch/stream-h-ide-oscilloscope-hud-jm0-219f920f-abf8-4f14-90a3-538504068769/docs/screenshots/stream-h/04-drift-input.png) |

| A3 · 日蚀光晕干涉仪 ([PR #30](https://github.com/taekchef/Hoop/pull/30)) | G1 · 液态水银微雕 ([PR #31](https://github.com/taekchef/Hoop/pull/31)) | E1 · Apple 原生灵动翼 ([PR #32](https://github.com/taekchef/Hoop/pull/32)) | F3 · 瑞士排版标尺 ([PR #33](https://github.com/taekchef/Hoop/pull/33)) |
| :---: | :---: | :---: | :---: |
| ![A3 drift-input](https://raw.githubusercontent.com/taekchef/Hoop/stitch/feat/stream-a3-eclipse-corona-hud-jm0-f057335f-2403-480e-8f4e-6cdad7007873/docs/previews/stream-a3/04-drift-input.png) | ![G1 drift-input](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/a91c4baf-a141-4d02-baf6-e40fcc258614/04-drift-input.png?raw=true) | ![E1 drift-input](https://raw.githubusercontent.com/taekchef/Hoop/stitch/stream-e-apple-native-notch-jm0-1215df16-2903-4350-87e0-a5bda8b4bf8b/docs/screenshots/stream-e/drift-input.png) | ![F3 drift-input](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/cb828268-62e3-421e-9486-a79fd413f70e/05-drift-input.png?raw=true) |

---

### 4. 已解决回执态（`resolved`）

| D1 · 谐波声浪浮标 ([PR #22](https://github.com/taekchef/Hoop/pull/22)) | C1 · OP-1 阳极铝 ([PR #23](https://github.com/taekchef/Hoop/pull/23)) | A2 · 磁力双弧张力桥 ([PR #24](https://github.com/taekchef/Hoop/pull/24)) | B3 · 单行横向抽屉 ([PR #25](https://github.com/taekchef/Hoop/pull/25)) |
| :---: | :---: | :---: | :---: |
| ![D1 resolved](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/855ac503-3c74-4e1d-90e3-9d1bb5030ee9/resolved.png?raw=true) | ![C1 resolved](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/730c96ca-e872-4646-b0b6-b9d3f8ca332d/c1-resolved.png?raw=true) | ![A2 resolved](https://raw.githubusercontent.com/taekchef/Hoop/stitch/stream-a2-magnetic-dual-arc-hud-jm0-4f47e587-2990-4d2d-98e1-ba922ca0c117/docs/previews/stream-a2/05-resolved.png) | ![B3 resolved](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/fc7be944-1ff9-436a-b098-62860c2d9158/resolved.png?raw=true) |

| D3 · 无框极光丝带 ([PR #26](https://github.com/taekchef/Hoop/pull/26)) | B1 · 极薄硬件灵动岛 ([PR #27](https://github.com/taekchef/Hoop/pull/27)) | C3 · 航电罗盘 ([PR #28](https://github.com/taekchef/Hoop/pull/28)) | H · IDE 矢量示波 ([PR #29](https://github.com/taekchef/Hoop/pull/29)) |
| :---: | :---: | :---: | :---: |
| ![D3 resolved](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/195ece4c-a794-4237-9902-5b2666d90b29/resolved.png?raw=true) | ![B1 resolved](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/d3ff0503-e4c2-475f-9f9a-b061b2be9a90/resolved.png?raw=true) | ![C3 resolved](https://raw.githubusercontent.com/taekchef/Hoop/stitch/feat/stream-c3-avionics-compass-jm0-b9a2ef0a-8f3f-4c47-9a5d-3912881e8462/docs/screenshots/stream-c3/05-resolved.png) | ![H resolved](https://raw.githubusercontent.com/taekchef/Hoop/stitch/stream-h-ide-oscilloscope-hud-jm0-219f920f-abf8-4f14-90a3-538504068769/docs/screenshots/stream-h/05-resolved.png) |

| A3 · 日蚀光晕干涉仪 ([PR #30](https://github.com/taekchef/Hoop/pull/30)) | G1 · 液态水银微雕 ([PR #31](https://github.com/taekchef/Hoop/pull/31)) | E1 · Apple 原生灵动翼 ([PR #32](https://github.com/taekchef/Hoop/pull/32)) | F3 · 瑞士排版标尺 ([PR #33](https://github.com/taekchef/Hoop/pull/33)) |
| :---: | :---: | :---: | :---: |
| ![A3 resolved](https://raw.githubusercontent.com/taekchef/Hoop/stitch/feat/stream-a3-eclipse-corona-hud-jm0-f057335f-2403-480e-8f4e-6cdad7007873/docs/previews/stream-a3/05-resolved.png) | ![G1 resolved](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/a91c4baf-a141-4d02-baf6-e40fcc258614/05-resolved.png?raw=true) | ![E1 resolved](https://raw.githubusercontent.com/taekchef/Hoop/stitch/stream-e-apple-native-notch-jm0-1215df16-2903-4350-87e0-a5bda8b4bf8b/docs/screenshots/stream-e/resolved.png) | ![F3 resolved](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/cb828268-62e3-421e-9486-a79fd413f70e/06-resolved.png?raw=true) |

---

### 5. 初始化引导态（`setup`）

> 注：A2（PR #24）与 A3（PR #30）未单独提供 `setup` 截图，此处回退展示其 `overview` 总览图。

| D1 · 谐波声浪浮标 ([PR #22](https://github.com/taekchef/Hoop/pull/22)) | C1 · OP-1 阳极铝 ([PR #23](https://github.com/taekchef/Hoop/pull/23)) | A2 · 总览回退 ([PR #24](https://github.com/taekchef/Hoop/pull/24)) | B3 · 单行横向抽屉 ([PR #25](https://github.com/taekchef/Hoop/pull/25)) |
| :---: | :---: | :---: | :---: |
| ![D1 setup](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/855ac503-3c74-4e1d-90e3-9d1bb5030ee9/setup.png?raw=true) | ![C1 setup](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/730c96ca-e872-4646-b0b6-b9d3f8ca332d/c1-setup.png?raw=true) | ![A2 overview](https://raw.githubusercontent.com/taekchef/Hoop/stitch/stream-a2-magnetic-dual-arc-hud-jm0-4f47e587-2990-4d2d-98e1-ba922ca0c117/docs/previews/stream-a2/00-overview.png) | ![B3 setup](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/fc7be944-1ff9-436a-b098-62860c2d9158/setup.png?raw=true) |

| D3 · 无框极光丝带 ([PR #26](https://github.com/taekchef/Hoop/pull/26)) | B1 · 极薄硬件灵动岛 ([PR #27](https://github.com/taekchef/Hoop/pull/27)) | C3 · 航电罗盘 ([PR #28](https://github.com/taekchef/Hoop/pull/28)) | H · IDE 矢量示波 ([PR #29](https://github.com/taekchef/Hoop/pull/29)) |
| :---: | :---: | :---: | :---: |
| ![D3 setup](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/195ece4c-a794-4237-9902-5b2666d90b29/setup.png?raw=true) | ![B1 setup](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/d3ff0503-e4c2-475f-9f9a-b061b2be9a90/setup.png?raw=true) | ![C3 setup](https://raw.githubusercontent.com/taekchef/Hoop/stitch/feat/stream-c3-avionics-compass-jm0-b9a2ef0a-8f3f-4c47-9a5d-3912881e8462/docs/screenshots/stream-c3/02-setup.png) | ![H setup](https://raw.githubusercontent.com/taekchef/Hoop/stitch/stream-h-ide-oscilloscope-hud-jm0-219f920f-abf8-4f14-90a3-538504068769/docs/screenshots/stream-h/02-setup.png) |

| A3 · 总览回退 ([PR #30](https://github.com/taekchef/Hoop/pull/30)) | G1 · 液态水银微雕 ([PR #31](https://github.com/taekchef/Hoop/pull/31)) | E1 · Apple 原生灵动翼 ([PR #32](https://github.com/taekchef/Hoop/pull/32)) | F3 · 瑞士排版标尺 ([PR #33](https://github.com/taekchef/Hoop/pull/33)) |
| :---: | :---: | :---: | :---: |
| ![A3 overview](https://raw.githubusercontent.com/taekchef/Hoop/stitch/feat/stream-a3-eclipse-corona-hud-jm0-f057335f-2403-480e-8f4e-6cdad7007873/docs/previews/stream-a3/00-overview.png) | ![G1 setup](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/a91c4baf-a141-4d02-baf6-e40fcc258614/02-setup.png?raw=true) | ![E1 setup](https://raw.githubusercontent.com/taekchef/Hoop/stitch/stream-e-apple-native-notch-jm0-1215df16-2903-4350-87e0-a5bda8b4bf8b/docs/screenshots/stream-e/setup.png) | ![F3 setup](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/cb828268-62e3-421e-9486-a79fd413f70e/03-setup.png?raw=true) |

---

### 6. 检查中（`thinking` / `checking`）与总览补充

已提供独立检查中截图的 5 路方案：

| D1 · checking ([PR #22](https://github.com/taekchef/Hoop/pull/22)) | A2 · thinking ([PR #24](https://github.com/taekchef/Hoop/pull/24)) | D3 · checking ([PR #26](https://github.com/taekchef/Hoop/pull/26)) | A3 · thinking ([PR #30](https://github.com/taekchef/Hoop/pull/30)) | F3 · thinking ([PR #33](https://github.com/taekchef/Hoop/pull/33)) |
| :---: | :---: | :---: | :---: | :---: |
| ![D1 checking](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/855ac503-3c74-4e1d-90e3-9d1bb5030ee9/checking.png?raw=true) | ![A2 thinking](https://raw.githubusercontent.com/taekchef/Hoop/stitch/stream-a2-magnetic-dual-arc-hud-jm0-4f47e587-2990-4d2d-98e1-ba922ca0c117/docs/previews/stream-a2/02-thinking.png) | ![D3 checking](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/195ece4c-a794-4237-9902-5b2666d90b29/checking.png?raw=true) | ![A3 thinking](https://raw.githubusercontent.com/taekchef/Hoop/stitch/feat/stream-a3-eclipse-corona-hud-jm0-f057335f-2403-480e-8f4e-6cdad7007873/docs/previews/stream-a3/02-thinking.png) | ![F3 thinking](https://github.com/taekchef/Hoop/blob/stitch/pr-assets/pr-assets/cb828268-62e3-421e-9486-a79fd413f70e/02-thinking.png?raw=true) |

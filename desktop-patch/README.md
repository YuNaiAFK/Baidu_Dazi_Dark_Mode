# desktop-patch · 给百度搭子（DuMate）入口 HTML 打等长深色补丁

给已安装的 **DuMate 桌面客户端**（Electron）加一个真正可用的深色模式，不改安装包、
不重打包 105 MB 的 `app.asar`：只做**等长内容替换**，字节数 / 偏移 / 头部 JSON / 总大小全部不变。

```
desktop-patch/
├── apply-dark.bat      打补丁（先备份 app.asar）
├── restore-asar.bat    从备份还原
├── patch-index.py      执行等长替换的脚本
├── dumate-dark.js      注入的深色脚本（放到 resources/ 下，asar 外面）
└── README.md
```

实测环境：DuMate `1.0.100`，Electron `43.1.1`（Chromium 150），Windows x64。

---

## 1. 为什么不用 CDP 注入

| 检查 | 结果 |
|---|---|
| 主进程命令行 | 确实带 `--remote-debugging-port=9222` |
| 9222 端口 | **没有监听**，`/json/version` 无响应 |
| 主进程实际监听 | 4760、4762、**16833** |
| 16833 是什么 | 返回 Electron/43.1.1 的 CDP 版本信息，但 `/json/list` 返回 `{"error":"Unauthorized"}` |
| 源码印证 | `build-ts-electron/component/iab-cdp-relay/relay.js` 的 `/json/list` 前先 `verifyHttpToken()`，token 来自 `IAB_RELAY_TOKEN_ENV` 或运行时随机生成 |

结论：16833 是应用自建的**内置浏览器 relay**（只列 IAB 面板的 tab），主窗口 DevTools 从未打开，
外部 CDP 注入主界面这条路走不通。

---

## 2. 怎么用

1. **完全退出搭子**：关窗口 → 托盘图标右键 → 退出。
2. 双击 **`apply-dark.bat`**。它会：
   - 检查应用是否真的退出（没退出就停下）
   - 首次运行把 `app.asar` 备份为 `app.asar.dumate-backup`
   - 把 `dumate-dark.js` 放到 `resources\` 下
   - 在 `index.html` 里插入一行引用，并补齐到**与原来完全相同的字节数**
3. 重新打开搭子。右下角出现 ☀ 按钮即生效，点它切深色 / 浅色。

**恢复原样**：退出搭子，双击 `restore-asar.bat`。

> 之后**只改 `resources\dumate-dark.js` 不需要重打 asar**——脚本是从外部文件加载的，
> 覆盖这个文件、重启客户端即可，asar 不用动。

---

## 3. 它到底改了什么

- `app.asar` 内 `frontend/index.html`：删掉 HTML 注释与缩进（腾出约 264 字节），
  在 `</head>` 前插一行 `<script src="file:///…/resources/dumate-dark.js"></script>`，
  再用空格补齐到**原来的字节数**。头部 JSON、所有偏移、asar 总大小都没动。
- `resources\dumate-dark.js`（asar 外，新增）：注入深色样式 + 右下角切换按钮 + `localStorage` 记忆。

正因为字节数不变，还原只是把备份覆盖回去，不留结构痕迹。

---

## 4. 深色是怎么实现的（v4：运行时对比度自愈）

这个客户端**没有设计令牌层**（`prefers-color-scheme` / `data-theme` / `.dark` / `--tw-` 的出现次数都是 0，
硬编码 `#fff` 有 372 处），所以只能整屏反色：

```css
html.dm-dark body { filter: invert(1) hue-rotate(180deg) contrast(.98) brightness(.99) }
html.dm-dark img:not([src*=".svg"]), video, canvas, iframe { filter: invert(1) hue-rotate(180deg) }
```

反色的好处是背景、阴影、分割线一次到位；坏处是**原本的白字会被翻成黑字**，
压在反转后的深底上看不见。v1~v3 曾试图用写死的 CSS 去"补颜色"，结果越补越黑
（写进 CSS 的亮色本身也会被反转）。

v4 换了思路：**不再猜，改成运行时测量 + 自动纠正**。

1. 对每个含文字的节点，取 `color`、`background-color`（沿祖先链 over 合成）、
   以及祖先链上累积的 `opacity`；
2. 用 CSS filter 的 `invert(1)` + `hue-rotate(180deg)` 矩阵算出**这一像素在屏幕上真正的渲染色**；
3. 用 WCAG 相对亮度算对比度，低于 **3:1** 就地把前景换成正确极性：
   屏幕上要亮字 → CSS 里写深色；屏幕上要深字 → CSS 里写浅色；
4. 背景是图片 / 渐变（测不出像素）时，只救两种：已渲染成暗字的**大字号标题**，
   以及对比度低到 1.6:1 以下（肉眼等于糊在一起）的文字；
5. `requestAnimationFrame` 分片扫描（每帧 260 个节点，不卡界面），
   配合定时补扫 + `MutationObserver` 增量复测，覆盖单页应用异步渲染的内容；
6. 切回浅色时，把所有注入的 inline 样式**按原值还原**，不留痕迹。

---

## 5. 风险（动手前请看）

1. **asar 完整性校验**：若打包时开了 asar integrity fuse，改内容会校验失败（表现为打不开）。
   脚本会先备份；出问题用 `restore-asar.bat` 还原（或把 `app.asar.dumate-backup` 改名回 `app.asar`）。
   本机与已知机器上**未触发**校验，客户端正常启动。
2. **自动更新会覆盖**：客户端从 CDN 拉更新，升级后 `resources` 整个被替换，需要重打一次。
3. **色相会偏**：整屏反色不是重新配色，蓝会偏橙、绿会偏紫；照片/视频已二次反色保持原色。
4. **`filter` 会把 `position: fixed` 的定位基准从视口变成 body**，个别下拉 / tooltip 可能错位。
   真遇上，把 `html.dm-dark body` 那条改成 `html.dm-dark #root`。
5. **标题栏与原生菜单不受影响**：它们在主进程层（`nativeTheme` / `titleBarOverlay`），外部注入够不到。
   要改只能走 `electron/` 里的主进程模块。

---

## 6. 验证记录

| 项 | 状态 |
|---|---|
| `patch-index.py` 语法 / `dumate-dark.js` 语法 | 通过（`node --check`） |
| 迷你 asar 全流程：`--check` 不写盘 / 总大小不变 / 偏移不变 / 注入行存在 / 幂等 / `--restore` 字节级还原 | 14 项断言全过 |
| 真实 `app.asar`（105 MB）实打 | 已执行：`index.html` 26984170 offset、1715 B 保持，客户端正常启动 |
| 界面变深 | 已生效（右下角 ☀ 按钮存在） |
| v4 对比度自愈（对比度 <3:1 修正、opacity 弱化、图片背景不乱改、浅色还原） | jsdom 8/8 断言通过 |
| 逐屏人工观感（主页标题、任务列表、弹窗、设置） | 持续迭代中，遇到看不清的地方按截图回归 |

---

## 7. 如果哪天官方支持深色

判断依据很硬：这个客户端从 CSS 到组件都按浅色写死，需要官方引入设计令牌（design token）层。
改造清单见上级目录 `README.md` 的第 7、8 节。
---

## 8. v6：为什么首页大字仍看不见（以及怎么修）

整屏反色会把「黑字」翻成白字，但有两类东西不按这个规则走：

1. **透明底 + 深色字形的素材**（首页那两行大字最像这种）。它们是位图/画布，被
   `img/canvas { filter: invert(1) }` 二次反转「保护」回原色 —— 黑字仍是黑字，
   压在深色背景上就消失了。v6 对 `img`/`canvas` 做像素采样：**透明占比 > 25% 且前景平均亮度 < 0.5**
   就判为文字型素材，加 `data-dm-follow` 取消二次反转，让它跟随整体反转变亮；
   采样拿不到（`file://` 图片会污染画布）时，用「宽高比 ≥ 2.2 且高 ≤ 220」的形状兜底。
2. **被误判极性的文字**。v5 按「底偏暗 / 偏亮」二选一，但底亮度落在 0.35~0.5 之间时
   会把字写浅（屏幕反而变暗）。v6 把分界提到 **0.5**，并且永不把字写浅到不可读：
   只要渲染色偏暗就翻亮；大字号（≥28px）在对比度不足时一律翻亮。

同时 v6 会把每轮修正结果写进 `localStorage['dm-diag-v6']`（最多 60 条，含标签、类名、
字号、颜色、背景、判定依据）。这份诊断存在客户端自己的 LevelDB 里
（`%APPDATA%\qianfan-desktop-app\Local Storage\leveldb\*.log`），可以直接从磁盘读出来定位问题，
不需要开 DevTools。

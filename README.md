# dumate-dark-mode

**桌面客户端深色模式套件。** 面向 Web 技术栈的桌面客户端（Electron / Tauri）——渲染层主题令牌 + 开箱可用的设置面板 + 主进程原生主题同步 + 标题栏配色 + 无白闪启动。零构建、零运行时依赖，也能直接在浏览器里用。

```
dumate-dark-mode/
├── dark-mode.js            # 渲染层插件：令牌 / 四模式 / 面板 / 持久化（约 900 行）
├── desktop-bridge.js       # 渲染层 ↔ 主进程的桥（防回环）
├── demo.html               # 离线可打开的演示：模拟客户端界面 + 组件体检
├── electron/
│   ├── dark-mode-main.js   # 主进程模块：nativeTheme / 窗口底色 / 标题栏 / IPC / 定时
│   ├── preload.js          # contextBridge 只暴露 get / set / toggle / onChanged
│   └── example-main.js     # 完整可参照的 main.js（无白闪启动顺序）
├── tauri/
│   └── tauri-theme.js      # Tauri 2.x 窗口原生主题同步
└── README.md
```

---

## 1. 为什么桌面端不能只改 CSS

浏览器里换深色只是换颜色；桌面客户端里，用户看到的是**三层东西**，少同步一层就会露馅：

| 层 | 谁负责 | 不同步的后果 |
|---|---|---|
| 窗口底色 / 标题栏 | Electron `BrowserWindow` + `titleBarOverlay`，Tauri 窗口主题 | 内容深了，标题栏还是白的一条；或启动瞬间白闪 |
| 原生 UI（菜单栏、右键菜单、系统对话框、滚动条、日期选择器） | `nativeTheme.themeSource` | 界面全黑，右键菜单蹦出来一个纯白的 |
| 页面内容 | 渲染层 CSS 令牌 | —— 这一层才是纯前端能搞定的部分 |

所以这个套件的重点不是「再写一套深色 CSS」，而是**让这三层始终同源**：用户在面板里点一次，落盘一次，`nativeTheme` 变一次，标题栏刷一次，所有窗口广播一次。

---

## 2. Electron 接入（5 步）

### ① 放置文件

把 `dark-mode.js`、`desktop-bridge.js` 放进渲染层资源目录，`electron/*` 放进主进程目录。

### ② 主进程创建模块

```js
const { app, ipcMain, nativeTheme, BrowserWindow } = require('electron');
const { createDesktopDarkMode } = require('./electron/dark-mode-main');

const ddm = createDesktopDarkMode({ app, ipcMain, nativeTheme, BrowserWindow });

app.whenReady().then(() => {
  ddm.attach();           // 注册 IPC + 监听系统主题，并按存档先落一次主题
  createWindow();
});
```

### ③ 建窗时消费主题（这一步决定有没有白闪）

```js
const win = new BrowserWindow({
  width: 1180, height: 780,
  show: false,                                   // 先不显示
  backgroundColor: ddm.getWindowBackground(),    // 首帧就是深色
  titleBarStyle: 'hidden',
  titleBarOverlay: ddm.getTitleBarOverlay(),     // { color, symbolColor, height }
  webPreferences: {
    preload: path.join(__dirname, 'preload.js'),
    contextIsolation: true,
    nodeIntegration: false
  }
});

ddm.attachWindow(win);                           // 窗口创建后立刻对齐底色
win.once('ready-to-show', () => win.show());     // 渲染完成再露脸
```

### ④ 渲染进程接桥

```html
<script src="dark-mode.js"></script>
<script src="desktop-bridge.js"></script>
<script>
  DumateDarkMode.preflight();                       // 防白闪，越早越好
  const dm = DumateDarkMode.init({ mode: 'system' });
  DumateDarkBridge.attachRenderer(dm, window.desktopTheme);
</script>
```

### ⑤ 自定义标题栏（可选）

如果 `titleBarStyle: 'hidden'` 且自己画标题栏，记得给拖拽区：

```css
.titlebar { -webkit-app-region: drag; }
.titlebar button { -webkit-app-region: no-drag; }
```

标题栏底色用 `var(--dm-bg-sidebar)`，和 `titleBarOverlay.color` 会自然对齐（两边的取值表在 `electron/dark-mode-main.js` 的 `CHROME_*` 常量里）。

---

## 3. Tauri 接入

```js
import { getCurrentWindow } from '@tauri-apps/api/window';
import { createTauriThemeSync } from './tauri/tauri-theme.js';

const sync = createTauriThemeSync(getCurrentWindow);
const dm = DumateDarkMode.init({ mode: 'system' });

sync.apply(dm.getTheme());                  // 启动先同步一次
dm.subscribe(({ theme }) => sync.apply(theme));
```

`tauri.conf.json` 里给窗口指定 `"theme": "Dark"` 可让首帧就是深色；Windows 上要自定义标题栏配色需 `"decorations": false` 并自绘标题栏。

> Tauri 部分为 API 调用片段（v2.x），本机没有 Tauri 运行时，未做实际编译验证；Electron 部分则有 mock 行为测试覆盖（见第 9 节）。

---

## 4. 无白闪启动顺序

顺序错了就会出现「先白一下再变黑」，这是桌面深色最常见的翻车点。正确的五个动作：

1. `BrowserWindow.backgroundColor = ddm.getWindowBackground()` —— 窗口还没画内容时，用这个色兜底
2. `show: false` + `ready-to-show` 后再 `show()` —— 不给"空白窗口"露脸的机会
3. 渲染层 `head` 里同步执行 `DumateDarkMode.preflight()` —— 首屏绘制前就把 `data-dm-theme` 落到 `<html>`
4. `attachRenderer` 拉主进程存档 —— 用户在另一台设备/上次会话设的深色，开机即生效
5. 自定义标题栏用 `var(--dm-bg-sidebar)`，且与 `titleBarOverlay.color` 取同一个值

---

## 5. 渲染层 API

`DumateDarkMode.init(options)` 返回实例，重复调用返回同一个实例。

| 参数 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `mode` | `'light'\|'dark'\|'system'\|'schedule'` | `'system'` | 初始模式 |
| `preset` | `'graphite'\|'oled'\|'midnight'\|'violet'` | `'graphite'` | 深色配色 |
| `accent` | `'blue'\|'cyan'\|'green'\|'violet'\|'pink'\|'amber'` | `'blue'` | 强调色 |
| `brightness` / `contrast` / `warmth` | `0.8–1.2` / `0.9–1.3` / `0–0.4` | `1` / `1` / `0` | 显示微调 |
| `schedule` | `{start,end}` | `19:00`/`07:00` | 定时时段，支持跨零点 |
| `sidebarDeep` / `dimMedia` / `boostText` | boolean | `true` | 三个高级开关 |
| `panel` | boolean | `true` | 是否挂载自带面板 |
| `persist` | boolean | `true` | 是否写 `localStorage`（接了 Electron 桥后可交给主进程） |
| `adjustTarget` | Element \| false | `document.body` | 亮度/对比度滤镜作用节点 |

实例方法：`setMode` `setPreset` `setAccent` `setAdjust(key,value)` `setSchedule(part,hhmm)` `setToggle(key,bool)` `setConfig(patch)` `reset()` `getConfig()` `getTheme()` `subscribe(fn)` `apply()` `openPanel()` `closePanel()` `togglePanel()` `destroy()`。

全局：`DumateDarkMode.preflight()`、`.util`（`resolveTheme` `inWindow` `contrastRatio` `hexToRgb` `pickOnColor`）、事件 `dmdarkmode:change`（`detail = {theme, config}`）。

---

## 6. 主进程 API

| 方法 | 说明 |
|---|---|
| `attach()` | 注册 IPC、监听 `nativeTheme.updated`，并按存档应用一次主题 |
| `attachWindow(win)` | 新窗口创建后调用，刷底色与标题栏，并在 `closed` 时自动解绑 |
| `setConfig(patch)` | 合并式更新 → 落盘 → 应用 → 广播 |
| `toggle()` | 深/浅互切（托盘菜单、全局快捷键用） |
| `refresh()` | 手动重算（如系统休眠恢复后） |
| `getWindowBackground()` / `getTitleBarOverlay()` | 建窗前取色，防白闪 |
| `getConfig()` / `getTheme()` / `getState()` | 读当前状态 |
| `dispose()` | 退出前清理定时器与窗口引用 |

IPC 通道：`ddm:get`（invoke）、`ddm:set`（send）、`ddm:toggle`（invoke）、`ddm:changed`（主进程 → 所有窗口广播）。

存档位置：`app.getPath('userData')/dark-mode.json`。

---

## 7. 令牌清单

插件在 `<html>` 上写 `data-dm-theme`（`light`/`dark`）、`data-dm-preset`、`data-dm-sidebar`、`data-dm-dim-media`、`data-dm-boost-text`，并定义：

| 变量 | 用途 |
|---|---|
| `--dm-bg` | 页面底色（窗口底色取同值） |
| `--dm-bg-sidebar` | 侧栏 / 标题栏底色 |
| `--dm-surface` | 卡片 / 气泡 / 面板 |
| `--dm-surface-hover` | 悬停、斑马纹 |
| `--dm-border` | 分割线与描边 |
| `--dm-fg` / `--dm-fg-muted` | 主文字 / 次要文字 |
| `--dm-code-bg` / `--dm-input-bg` | 代码块 / 输入框 |
| `--dm-shadow` | 阴影 |
| `--dm-accent` / `--dm-accent-soft` / `--dm-accent-fg` | 强调色与其上的文字色 |

---

## 8. 宿主改造清单

| 原来写的 | 换成 |
|---|---|
| `background: #fff` | `var(--dm-bg)` 或 `var(--dm-surface)` |
| `color: #111` / `#888` | `var(--dm-fg)` / `var(--dm-fg-muted)` |
| `border: 1px solid #e5e5e5` | `1px solid var(--dm-border)` |
| 输入框 `background: #f5f5f5` | `var(--dm-input-bg)` |
| `box-shadow: ...rgba(0,0,0,.08)` | `var(--dm-shadow)` |
| 主按钮 `background: #2f6bff` | `var(--dm-accent)` + `var(--dm-accent-fg)` |
| 写死 `color-scheme: light` | 删掉，插件会跟着切 |

容易漏的：`img` 白底、`iframe`、`<select>` 下拉、日期选择弹层、滚动条。前两个换成 `var(--dm-surface)`；后三个靠 `nativeTheme` + `color-scheme` 交给系统画。

---

## 9. 桌面端专属注意事项

**亮度/对比度用 `filter`，会和拖拽区打架。** `filter`（以及 `transform`）会打断 `-webkit-app-region: drag`，自定义标题栏会出现「拖不动窗口」。解决办法：`adjustTarget: '#app-body'` 指到内容容器，别作用在含标题栏的 `body` 上；或者 `adjustTarget: false` 关掉滤镜，只用面板里的其它项。

**`setTitleBarOverlay` 只在 Windows 10+ 且窗口用 `titleBarStyle:'hidden'` 时有效**，其它情况调用会抛错——模块里已经 try/catch 掉了，不会崩，但也不会有效果。

**macOS 的交通灯按钮位置不受 `titleBarOverlay` 控制**，靠 `trafficLightPosition`；深色下若要更贴合，可配合 `vibrancy: 'under-window'` 与 `visualEffectState`。

**原生菜单栏（macOS 顶部菜单）跟随系统，不受 `nativeTheme.themeSource` 的 'dark' 强制**——它只认系统外观；这是平台限制，不是 bug。

**多窗口**：`attachWindow` 每个窗口都要调一次；`ddm:changed` 会广播给所有窗口，多窗口不会各走各的。

**托盘图标**要准备深浅两版，切主题时换图；示例里留了位置但没塞图标资源。

---

## 10. 校验说明

| 部分 | 验证方式 | 结论 |
|---|---|---|
| `dark-mode.js` 纯函数 | 31 条断言（主题解析、跨零点、配置归一、对比度） | 通过 |
| `dark-mode.js` DOM 行为 | jsdom 加载 `demo.html`，31 项断言（面板、点击、滑杆、定时、订阅、ESC、持久化、destroy） | 通过 |
| `electron/dark-mode-main.js` | 用替身 app/ipcMain/nativeTheme/BrowserWindow 跑行为测试：themeSource 切换、底色与标题栏取值、落盘、广播、定时模式、与渲染层解析规则一致性 | 通过 |
| `desktop-bridge.js` | jsdom + 假 bridge：拉存档、防抖回写、远端变化应用且不回环、解绑 | 通过 |
| 真实 Electron / Tauri 运行时 | 本机无运行时，未跑 | **未验证**：窗口层级、原生菜单、托盘请在你的项目里实测 |

---

## 12. 已安装客户端的注入方案（desktop-patch/）

上面讲的是**有源码、能改构建**的接入方式。如果客户端已经装在用户机器上、拿不到源码
（例如百度搭子 DuMate 1.0.100 / Electron 43.1.1），`desktop-patch/` 提供了另一条路：

- **等长补丁**：只改 `app.asar` 内 `frontend/index.html` 的内容，字节数 / 偏移 / 头部 JSON / 总大小全不变，不重打包 105 MB。
- **外部注入脚本**：`dumate-dark.js` 放在 `resources/` 下（asar 外），改它不需要重打 asar，覆盖文件重启即可。
- **运行时对比度自愈**：目标客户端没有设计令牌层（`--var` 为 0，硬编码 `#fff` 372 处），
  只能整屏 `filter: invert(1) hue-rotate(180deg)`；随之而来的"白字变黑字看不见"，
  由脚本实测每个文字节点的渲染色与底色、按 WCAG 算对比度后就地修正，而不是靠写死颜色去猜。

详见 [`desktop-patch/README.md`](desktop-patch/README.md)。

---

## 13. 版本

`v1.2.0` · 零构建 · 无第三方依赖 · Electron 主进程模块仅用 Node 内置 `fs` / `path`
# dumate-dark-mode

百度搭子风格的深色模式插件。给 Web 应用提供**一套主题令牌 + 模式切换逻辑 + 一个开箱可用的设置面板**，零依赖、单文件、原生 JS。

它负责「主题怎么算、怎么存、怎么切」；界面长什么样由你的应用决定 —— 把颜色换成 `var(--dm-*)` 就能吃到深色。

```
dumate-dark-mode/
├── dark-mode.js   # 插件本体（约 900 行，含样式、面板、逻辑）
├── demo.html      # 完整演示：模拟搭子界面 + 组件体检
└── README.md
```

---

## 1. 三步接入

```html
<!-- ① head 里尽早加载，并先落一次主题，避免首屏闪白 -->
<script src="dark-mode.js"></script>
<script>DumateDarkMode.preflight();</script>

<!-- ② 你的样式里把颜色换成令牌 -->
<style>
  body { background: var(--dm-bg); color: var(--dm-fg); }
  .card { background: var(--dm-surface); border: 1px solid var(--dm-border); }
</style>

<!-- ③ body 末尾初始化 -->
<script>
  const dm = DumateDarkMode.init({
    mode: 'system',      // light | dark | system | schedule
    preset: 'graphite',  // graphite | oled | midnight | violet
    accent: 'blue'       // blue | cyan | green | violet | pink | amber
  });
</script>
```

初始化后右下角会出现悬浮按钮，点开就是设置面板：模式、定时时段、四套深色配色、六种强调色、亮度/对比度/护眼微调、三个高级开关、重置与复制配置。所有设置写进 `localStorage`，刷新后保留。

不想用自带面板就传 `panel: false`，只把 `dm` 当你自己的设置 UI 的数据源（配合 `subscribe`）。

---

## 2. 为什么不会闪白

`preflight()` 在首屏绘制前读一次已存配置，直接把 `data-dm-theme` / `data-dm-preset` 写到 `<html>` 上，CSS 令牌立刻生效。

```html
<script src="dark-mode.js"></script>
<script>DumateDarkMode.preflight();</script>
```

两个脚本放在 `<head>` 里、不要加 `defer`。如果你走打包器、没办法在 head 里同步执行，用一个内联小脚本顶上：

```html
<script>
try {
  var c = JSON.parse(localStorage.getItem('dumate-dark-mode') || '{}');
  var dark = c.mode === 'dark' ||
    (c.mode !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  if (dark) document.documentElement.setAttribute('data-dm-theme', 'dark');
} catch (e) {}
</script>
```

---

## 3. API

`DumateDarkMode.init(options)` 返回实例，重复调用返回同一个实例。

### init 选项

| 参数 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `mode` | `'light'\|'dark'\|'system'\|'schedule'` | `'system'` | 初始模式 |
| `preset` | 预设 id | `'graphite'` | 深色配色 |
| `accent` | 强调色 id | `'blue'` | 按钮、链接、选中态 |
| `brightness` | `0.8`–`1.2` | `1` | 亮度 |
| `contrast` | `0.9`–`1.3` | `1` | 对比度 |
| `warmth` | `0`–`0.4` | `0` | 护眼暖色遮罩 |
| `schedule` | `{start,end}` | `19:00`/`07:00` | 定时模式时段，支持跨零点 |
| `sidebarDeep` | boolean | `true` | 侧栏加深一档 |
| `dimMedia` | boolean | `true` | 深色下图片/视频降亮 |
| `boostText` | boolean | `true` | 深色下提高次要文字对比度 |
| `panel` | boolean | `true` | 是否挂载自带面板 |
| `persist` | boolean | `true` | 是否读写 localStorage |
| `storageKey` | string | `'dumate-dark-mode'` | 存储键名 |
| `target` | Element | `document.documentElement` | 令牌挂载节点 |
| `adjustTarget` | Element \| false | `document.body` | 亮度/对比度滤镜作用节点，`false` 关闭滤镜 |

也可以整体传 `config: {...}`，等价于逐项传。

### 实例方法

| 方法 | 说明 |
|---|---|
| `setMode(mode)` | 切模式 |
| `setPreset(id)` / `setAccent(id)` | 切配色 / 强调色 |
| `setAdjust(key, value)` | `brightness` \| `contrast` \| `warmth`，值会被 clamp |
| `setSchedule(part, hhmm)` | `'start'` 或 `'end'` |
| `setToggle(key, bool)` | 三个高级开关 |
| `setConfig(patch)` | 批量改 |
| `reset()` | 回到初始/默认配置 |
| `getConfig()` / `getTheme()` | 读当前配置 / 当前生效主题（`light`\|`dark`） |
| `subscribe(fn)` | 订阅主题变化，返回取消函数；回调收到 `{theme, config}` |
| `apply()` | 手动重算并落盘 |
| `openPanel()` / `closePanel()` / `togglePanel()` | 控制面板 |
| `destroy()` | 卸载面板、监听、滤镜，清掉属性 |

### 全局

| 名称 | 说明 |
|---|---|
| `DumateDarkMode.preflight()` | 首屏前置应用，返回 `{theme, config}` |
| `DumateDarkMode.version` | 版本号 |
| `DumateDarkMode.PRESETS` / `.ACCENTS` / `.DEFAULT_CONFIG` | 数据源，可用来渲染你自己的设置页 |
| `DumateDarkMode.util` | `resolveTheme` / `inWindow` / `contrastRatio` / `hexToRgb` / `pickOnColor` 等纯函数 |
| `document` 事件 `dmdarkmode:change` | `detail` 为 `{theme, config}` |

```js
const dm = DumateDarkMode.init();
document.addEventListener('dmdarkmode:change', (e) => {
  console.log(e.detail.theme);           // 'light' | 'dark'
  document.querySelector('meta[name=theme-color]').content =
    e.detail.theme === 'dark' ? '#191a1d' : '#ffffff';
});
```

---

## 4. 令牌清单

插件在 `<html>` 上写 `data-dm-theme`（`light`/`dark`）、`data-dm-preset`、`data-dm-sidebar`、`data-dm-dim-media`、`data-dm-boost-text`，并定义这些变量：

| 变量 | 用途 |
|---|---|
| `--dm-bg` | 页面底色 |
| `--dm-bg-sidebar` | 侧栏底色（受「侧栏加深」开关影响） |
| `--dm-surface` | 卡片 / 气泡 / 面板底色 |
| `--dm-surface-hover` | 悬停、斑马纹 |
| `--dm-border` | 分割线与描边（低透明度） |
| `--dm-fg` | 主文字 |
| `--dm-fg-muted` | 次要文字、占位符 |
| `--dm-code-bg` | 代码块、行内代码底色 |
| `--dm-input-bg` | 输入框、分段控件底色 |
| `--dm-shadow` | 阴影 |
| `--dm-accent` / `--dm-accent-soft` / `--dm-accent-fg` | 强调色、其淡色底、其上的文字色 |

想改配色：要么在插件之后覆盖同名变量，要么直接改 `dark-mode.js` 里的 `CSS` 常量（令牌集中在该字符串前半段）。

---

## 5. 宿主改造清单

按这个顺序替换，一次就能彻底深色：

| 原来写的 | 换成 |
|---|---|
| `background: #fff` | `var(--dm-bg)` 或 `var(--dm-surface)` |
| `color: #111` | `var(--dm-fg)` |
| `color: #888` | `var(--dm-fg-muted)` |
| `border: 1px solid #e5e5e5` | `1px solid var(--dm-border)` |
| `background: #f5f5f5`（输入框） | `var(--dm-input-bg)` |
| `box-shadow: 0 4px 12px rgba(0,0,0,.08)` | `var(--dm-shadow)` |
| `background: #2f6bff`（主按钮） | `var(--dm-accent)`，文字用 `var(--dm-accent-fg)` |
| 写死 `color-scheme: light` | 删掉，插件会跟着主题切 |

漏网的典型位置：`img` 白底、`iframe`、原生 `<select>` 下拉、`<input type=date>` 图标、滚动条。前两个用 `background: var(--dm-surface)`，后三个靠插件写入的 `color-scheme` 交给浏览器处理。

---

## 6. 注意事项

**亮度/对比度用的是 CSS filter。** 会对 `adjustTarget`（默认 `body`）加 `filter: brightness() contrast()`，只在非 1 时生效。副作用：`body` 会成为 `position: fixed` 子元素的包含块，并新建合成层。如果你的应用把浮层挂在 `body` 且依赖视口定位，传 `adjustTarget: '#app'` 指到内容容器，或者 `adjustTarget: false` 只用滑杆不起作用（此时建议把这两个滑杆从 UI 里去掉）。

**护眼暖色是遮罩。** 一个 `position: fixed; pointer-events: none` 的层叠在上面做乘法混合，所以面板本身也会被染色 —— 这是刻意的，护眼就该作用于整屏。

**WebView 里可用。** 依赖 `matchMedia`、`localStorage`、`CustomEvent`，iOS WKWebView 与 Android WebView 都支持；`localStorage` 不可用时自动跳过持久化，不报错。

**React / Vue 里**只初始化一次，别放在每次渲染都会跑的副作用里：

```jsx
useEffect(() => {
  const dm = DumateDarkMode.init({ mode: 'system', panel: false });
  const off = dm.subscribe(({ theme }) => setTheme(theme));
  return () => { off(); dm.destroy(); };
}, []);
```

**SSR** 下 `init()` 直接返回 `null`（没有 `document`），首屏主题交给 `preflight()` 或服务端渲染时写好的 `data-dm-theme`。

---

## 7. 演示

`demo.html` 直接用浏览器打开即可（不需要服务器）。里面是一个模拟搭子客户端：会话栏、对话流、工具调用卡片、代码块、表格、引用折叠，加上「组件体检」页 —— 每个组件都在当前主题下真实渲染，并实时算出 WCAG 对比度与 AA/AAA 判定。切换模式、配色、强调色、滑杆时，两边一起变。

---

## 8. 版本

`v1.0.0` · 单文件 · 无构建步骤 · 无第三方依赖
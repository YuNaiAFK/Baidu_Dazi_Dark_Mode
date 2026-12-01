/*!
 * dumate-dark-mode v1.1.0
 * 桌面客户端深色模式套件（渲染层）：主题令牌 + 切换逻辑 + 设置面板
 * 零依赖 / 单文件 / 原生 JS，可直接 <script> 引入，也可被打包器 import
 */
(function (global) {
  'use strict';

  var VERSION = '1.1.0';
  var STORAGE_KEY = 'dumate-dark-mode';
  var EVENT_NAME = 'dmdarkmode:change';

  /* ------------------------------------------------------------------ *
   * 数据定义
   * ------------------------------------------------------------------ */

  var MODES = ['light', 'dark', 'system', 'schedule'];

  // 预设的 bg / surface 只用于面板里的缩略色块，真正的令牌在 dark-mode.css
  var PRESETS = [
    { id: 'graphite', label: '石墨灰', bg: '#191a1d', surface: '#232429' },
    { id: 'oled', label: 'OLED 纯黑', bg: '#000000', surface: '#0d0d10' },
    { id: 'midnight', label: '午夜蓝', bg: '#0c141f', surface: '#141e2c' },
    { id: 'violet', label: '紫罗兰', bg: '#140f1d', surface: '#1f1830' }
  ];

  var ACCENTS = [
    { id: 'blue', label: '靛蓝', value: '#4b7bff' },
    { id: 'cyan', label: '青绿', value: '#22b8cf' },
    { id: 'green', label: '翠绿', value: '#22c55e' },
    { id: 'violet', label: '紫', value: '#8b5cf6' },
    { id: 'pink', label: '粉', value: '#ec4899' },
    { id: 'amber', label: '琥珀', value: '#f59e0b' }
  ];

  var DEFAULT_CONFIG = {
    mode: 'system',
    preset: 'graphite',
    accent: 'blue',
    brightness: 1,
    contrast: 1,
    warmth: 0,
    schedule: { start: '19:00', end: '07:00' },
    sidebarDeep: true,
    dimMedia: true,
    boostText: true
  };

  var CONFIG_KEYS = [
    'mode', 'preset', 'accent', 'brightness', 'contrast', 'warmth',
    'schedule', 'sidebarDeep', 'dimMedia', 'boostText'
  ];

  /* ------------------------------------------------------------------ *
   * 纯函数（无 DOM 依赖，可直接在 Node 里测试）
   * ------------------------------------------------------------------ */

  function clamp(n, min, max) {
    n = typeof n === 'number' ? n : parseFloat(n);
    if (!isFinite(n)) n = min;
    return Math.min(max, Math.max(min, n));
  }

  function isTimeString(s) {
    return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
  }

  function timeToMinutes(s) {
    var p = String(s).split(':');
    return (parseInt(p[0], 10) || 0) * 60 + (parseInt(p[1], 10) || 0);
  }

  /** 当前时刻是否落在 [start, end) 区间内，支持跨零点（如 19:00-07:00） */
  function inWindow(start, end, nowMinutes) {
    var s = timeToMinutes(start);
    var e = timeToMinutes(end);
    var n = typeof nowMinutes === 'number' ? nowMinutes : nowMinutesLocal();
    if (s === e) return false;
    if (s < e) return n >= s && n < e;
    return n >= s || n < e;
  }

  function nowMinutesLocal() {
    var d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  }

  function formatMinutes(m) {
    var h = Math.floor(m / 60), mm = m % 60;
    return (h < 10 ? '0' : '') + h + ':' + (mm < 10 ? '0' : '') + mm;
  }

  function findPreset(id) {
    for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i].id === id) return PRESETS[i];
    return null;
  }

  function findAccent(id) {
    for (var i = 0; i < ACCENTS.length; i++) if (ACCENTS[i].id === id) return ACCENTS[i];
    return null;
  }

  /**
   * 解析最终生效的主题。
   * env: { systemDark: bool, nowMinutes: number } —— 显式传入便于测试
   */
  function resolveTheme(cfg, env) {
    env = env || {};
    var sysDark = !!env.systemDark;
    var mode = cfg && cfg.mode ? cfg.mode : 'system';
    if (mode === 'light') return 'light';
    if (mode === 'dark') return 'dark';
    if (mode === 'schedule') {
      var sc = (cfg && cfg.schedule) || DEFAULT_CONFIG.schedule;
      return inWindow(sc.start, sc.end, env.nowMinutes) ? 'dark' : 'light';
    }
    return sysDark ? 'dark' : 'light';
  }

  function normalizeConfig(raw) {
    var src = raw && typeof raw === 'object' ? raw : {};
    var cfg = {};

    cfg.mode = MODES.indexOf(src.mode) >= 0 ? src.mode : DEFAULT_CONFIG.mode;
    cfg.preset = findPreset(src.preset) ? src.preset : DEFAULT_CONFIG.preset;
    cfg.accent = findAccent(src.accent) ? src.accent : DEFAULT_CONFIG.accent;

    cfg.brightness = Math.round(clamp(src.brightness == null ? 1 : src.brightness, 0.8, 1.2) * 100) / 100;
    cfg.contrast = Math.round(clamp(src.contrast == null ? 1 : src.contrast, 0.9, 1.3) * 100) / 100;
    cfg.warmth = Math.round(clamp(src.warmth == null ? 0 : src.warmth, 0, 0.4) * 100) / 100;

    var sc = src.schedule && typeof src.schedule === 'object' ? src.schedule : {};
    cfg.schedule = {
      start: isTimeString(sc.start) ? sc.start : DEFAULT_CONFIG.schedule.start,
      end: isTimeString(sc.end) ? sc.end : DEFAULT_CONFIG.schedule.end
    };

    cfg.sidebarDeep = typeof src.sidebarDeep === 'boolean' ? src.sidebarDeep : DEFAULT_CONFIG.sidebarDeep;
    cfg.dimMedia = typeof src.dimMedia === 'boolean' ? src.dimMedia : DEFAULT_CONFIG.dimMedia;
    cfg.boostText = typeof src.boostText === 'boolean' ? src.boostText : DEFAULT_CONFIG.boostText;

    return cfg;
  }

  function pickConfigKeys(obj) {
    var out = {};
    if (!obj || typeof obj !== 'object') return out;
    for (var i = 0; i < CONFIG_KEYS.length; i++) {
      var k = CONFIG_KEYS[i];
      if (Object.prototype.hasOwnProperty.call(obj, k)) out[k] = obj[k];
    }
    return out;
  }

  function mergeConfig() {
    var out = {};
    for (var i = 0; i < arguments.length; i++) {
      var s = arguments[i];
      if (!s || typeof s !== 'object') continue;
      for (var k in s) if (Object.prototype.hasOwnProperty.call(s, k)) out[k] = s[k];
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   * 颜色工具
   * ------------------------------------------------------------------ */

  function hexToRgb(input) {
    if (typeof input !== 'string') return null;
    var s = input.trim();
    var m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s);
    if (m) return { r: +m[1], g: +m[2], b: +m[3] };
    m = /^#([0-9a-fA-F]{3,8})$/.exec(s);
    if (!m) return null;
    var h = m[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    else if (h.length === 4) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2] + h[3] + h[3];
    else if (h.length !== 6 && h.length !== 8) return null;
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16)
    };
  }

  function channelLum(v) {
    v = v / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  function luminance(rgb) {
    return 0.2126 * channelLum(rgb.r) + 0.7152 * channelLum(rgb.g) + 0.0722 * channelLum(rgb.b);
  }

  /** WCAG 对比度，入参支持 #rgb / #rrggbb / rgb() */
  function contrastRatio(a, b) {
    var ca = hexToRgb(a), cb = hexToRgb(b);
    if (!ca || !cb) return 0;
    var la = luminance(ca), lb = luminance(cb);
    var hi = Math.max(la, lb), lo = Math.min(la, lb);
    return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
  }

  /** 在给定底色上挑一个可读性更好的前景色 */
  function pickOnColor(bg) {
    var white = contrastRatio(bg, '#ffffff');
    var dark = contrastRatio(bg, '#0b0b0f');
    return white >= dark ? '#ffffff' : '#0b0b0f';
  }

  function rgbaOf(hex, alpha) {
    var c = hexToRgb(hex);
    if (!c) return 'rgba(75,123,255,' + alpha + ')';
    return 'rgba(' + c.r + ',' + c.g + ',' + c.b + ',' + alpha + ')';
  }

  /* ------------------------------------------------------------------ *
   * 样式
   * ------------------------------------------------------------------ */

  var STYLE_ID = 'dmd-style';

  var CSS = [
    /* ---------- 令牌：浅色 ---------- */
    ':root{',
    '  --dm-bg:#ffffff;',
    '  --dm-bg-sidebar:#f6f6f9;',
    '  --dm-bg-sidebar-deep:#eef0f4;',
    '  --dm-surface:#ffffff;',
    '  --dm-surface-hover:#f2f3f7;',
    '  --dm-border:rgba(16,16,24,.10);',
    '  --dm-fg:#17171c;',
    '  --dm-fg-muted:#65656f;',
    '  --dm-code-bg:#f4f5f9;',
    '  --dm-input-bg:#f4f5f9;',
    '  --dm-shadow:0 1px 2px rgba(16,16,24,.06),0 10px 30px rgba(16,16,24,.08);',
    '  --dm-accent:#4b7bff;',
    '  --dm-accent-soft:rgba(75,123,255,.14);',
    '  --dm-accent-fg:#ffffff;',
    '  color-scheme:light;',
    '}',

    /* ---------- 令牌：深色（默认石墨灰） ---------- */
    '[data-dm-theme="dark"]{',
    '  --dm-bg:#191a1d;',
    '  --dm-bg-sidebar:#131417;',
    '  --dm-bg-sidebar-deep:#0e0f11;',
    '  --dm-surface:#232429;',
    '  --dm-surface-hover:#2b2d33;',
    '  --dm-border:rgba(255,255,255,.09);',
    '  --dm-fg:#e8e8ee;',
    '  --dm-fg-muted:#9c9caa;',
    '  --dm-code-bg:#101114;',
    '  --dm-input-bg:#1f2025;',
    '  --dm-shadow:0 1px 2px rgba(0,0,0,.55),0 14px 34px rgba(0,0,0,.45);',
    '  color-scheme:dark;',
    '}',

    /* ---------- 令牌：深色预设 ---------- */
    '[data-dm-theme="dark"][data-dm-preset="oled"]{',
    '  --dm-bg:#000000;',
    '  --dm-bg-sidebar:#000000;',
    '  --dm-bg-sidebar-deep:#000000;',
    '  --dm-surface:#0d0d10;',
    '  --dm-surface-hover:#161619;',
    '  --dm-border:rgba(255,255,255,.11);',
    '  --dm-fg:#f2f2f6;',
    '  --dm-fg-muted:#9a9aa6;',
    '  --dm-code-bg:#08080a;',
    '  --dm-input-bg:#121215;',
    '}',
    '[data-dm-theme="dark"][data-dm-preset="midnight"]{',
    '  --dm-bg:#0c141f;',
    '  --dm-bg-sidebar:#0a111a;',
    '  --dm-bg-sidebar-deep:#070d15;',
    '  --dm-surface:#141e2c;',
    '  --dm-surface-hover:#1b2839;',
    '  --dm-border:rgba(160,200,255,.13);',
    '  --dm-fg:#e2ecf8;',
    '  --dm-fg-muted:#8fa3bb;',
    '  --dm-code-bg:#08101a;',
    '  --dm-input-bg:#111b28;',
    '}',
    '[data-dm-theme="dark"][data-dm-preset="violet"]{',
    '  --dm-bg:#140f1d;',
    '  --dm-bg-sidebar:#100c17;',
    '  --dm-bg-sidebar-deep:#0b0810;',
    '  --dm-surface:#1f1830;',
    '  --dm-surface-hover:#281f3d;',
    '  --dm-border:rgba(200,170,255,.14);',
    '  --dm-fg:#ece7f8;',
    '  --dm-fg-muted:#a396bd;',
    '  --dm-code-bg:#0e0a15;',
    '  --dm-input-bg:#1a1429;',
    '}',

    /* ---------- 开关类属性 ---------- */
    '[data-dm-theme][data-dm-sidebar="deep"]{ --dm-bg-sidebar:var(--dm-bg-sidebar-deep); }',
    '[data-dm-theme="dark"][data-dm-boost-text="on"]{ --dm-fg-muted:#c0c0cd; }',
    '[data-dm-theme="dark"][data-dm-dim-media="on"] img,',
    '[data-dm-theme="dark"][data-dm-dim-media="on"] video{ filter:brightness(.86); }',

    /* ---------- 护眼暖色遮罩 ---------- */
    '.dmd-warmth{position:fixed;inset:0;pointer-events:none;z-index:2147483000;',
    '  background:#ffb066;opacity:0;mix-blend-mode:multiply;transition:opacity .2s ease;}',

    /* ---------- 悬浮按钮 ---------- */
    '.dmd-root{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;}',
    '.dmd-launcher{position:fixed;right:20px;bottom:20px;z-index:2147483100;width:44px;height:44px;',
    '  border-radius:50%;border:1px solid var(--dm-border);background:var(--dm-surface);color:var(--dm-fg);',
    '  box-shadow:var(--dm-shadow);display:flex;align-items:center;justify-content:center;cursor:pointer;',
    '  padding:0;transition:transform .18s ease,background .18s ease;}',
    '.dmd-launcher:hover{transform:translateY(-2px);background:var(--dm-surface-hover);}',
    '.dmd-launcher svg{width:20px;height:20px;display:block;}',

    /* ---------- 面板 ---------- */
    '.dmd-panel{position:fixed;right:16px;bottom:76px;z-index:2147483100;width:340px;max-width:calc(100vw - 32px);',
    '  max-height:calc(100vh - 108px);display:none;flex-direction:column;overflow:hidden;',
    '  border-radius:16px;border:1px solid var(--dm-border);background:var(--dm-surface);color:var(--dm-fg);',
    '  box-shadow:var(--dm-shadow);box-sizing:border-box;}',
    '.dmd-panel.dmd-open{display:flex;animation:dmd-in .2s ease both;}',
    '@keyframes dmd-in{from{opacity:0;transform:translateY(8px);}to{opacity:1;transform:none;}}',
    '.dmd-panel *{box-sizing:border-box;}',
    '.dmd-head{display:flex;align-items:center;justify-content:space-between;gap:8px;',
    '  padding:14px 16px 10px;border-bottom:1px solid var(--dm-border);}',
    '.dmd-title{font-size:14px;font-weight:600;letter-spacing:.2px;display:flex;align-items:baseline;gap:8px;}',
    '.dmd-title small{font-size:11px;font-weight:400;color:var(--dm-fg-muted);}',
    '.dmd-body{padding:12px 16px 4px;overflow-y:auto;overscroll-behavior:contain;}',
    '.dmd-sec{margin-bottom:16px;}',
    '.dmd-sec h3{margin:0 0 8px;font-size:12px;font-weight:600;color:var(--dm-fg-muted);',
    '  letter-spacing:.4px;text-transform:uppercase;}',
    '.dmd-hint{margin:8px 0 0;font-size:11px;line-height:1.5;color:var(--dm-fg-muted);}',

    '.dmd-btn{appearance:none;font:inherit;border:1px solid var(--dm-border);background:var(--dm-surface);',
    '  color:var(--dm-fg);border-radius:8px;padding:7px 10px;font-size:12px;cursor:pointer;',
    '  transition:background .15s ease,border-color .15s ease,color .15s ease;}',
    '.dmd-btn:hover{background:var(--dm-surface-hover);}',
    '.dmd-btn:focus-visible,.dmd-icon:focus-visible,.dmd-seg button:focus-visible,',
    '.dmd-preset:focus-visible,.dmd-accent:focus-visible,.dmd-switch:focus-visible{',
    '  outline:2px solid var(--dm-accent);outline-offset:2px;}',
    '.dmd-icon{appearance:none;font:inherit;border:0;background:transparent;color:var(--dm-fg-muted);',
    '  width:26px;height:26px;border-radius:6px;cursor:pointer;font-size:14px;line-height:1;padding:0;}',
    '.dmd-icon:hover{background:var(--dm-surface-hover);color:var(--dm-fg);}',

    /* 模式分段 */
    '.dmd-seg{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;padding:3px;',
    '  background:var(--dm-input-bg);border-radius:9px;}',
    '.dmd-seg button{appearance:none;font:inherit;border:1px solid transparent;background:transparent;',
    '  color:var(--dm-fg-muted);border-radius:7px;padding:6px 0;font-size:12px;cursor:pointer;}',
    '.dmd-seg button:hover{color:var(--dm-fg);}',
    '.dmd-seg button[aria-pressed="true"]{background:var(--dm-surface);color:var(--dm-fg);',
    '  border-color:var(--dm-border);box-shadow:0 1px 2px rgba(0,0,0,.12);}',

    /* 时间 */
    '.dmd-time{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dm-fg-muted);}',
    '.dmd-time label{display:flex;align-items:center;gap:6px;}',
    '.dmd-time input{font:inherit;font-size:12px;color:var(--dm-fg);background:var(--dm-input-bg);',
    '  border:1px solid var(--dm-border);border-radius:7px;padding:4px 6px;}',

    /* 预设卡片 */
    '.dmd-presets{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;}',
    '.dmd-preset{appearance:none;font:inherit;text-align:left;cursor:pointer;padding:8px;border-radius:10px;',
    '  border:1px solid var(--dm-border);background:var(--dm-bg);color:var(--dm-fg);',
    '  display:flex;align-items:center;gap:8px;transition:border-color .15s ease,transform .15s ease;}',
    '.dmd-preset:hover{transform:translateY(-1px);}',
    '.dmd-preset[aria-pressed="true"]{border-color:var(--dm-accent);box-shadow:0 0 0 2px var(--dm-accent-soft);}',
    '.dmd-swatch{width:30px;height:30px;border-radius:7px;flex:none;overflow:hidden;',
    '  border:1px solid rgba(255,255,255,.14);display:flex;flex-direction:column;}',
    '.dmd-swatch i{display:block;}',
    '.dmd-swatch i:first-child{height:11px;}',
    '.dmd-preset span{font-size:12px;line-height:1.3;}',

    /* 强调色 */
    '.dmd-accents{display:flex;gap:8px;flex-wrap:wrap;}',
    '.dmd-accent{appearance:none;width:26px;height:26px;border-radius:50%;border:2px solid transparent;',
    '  cursor:pointer;padding:0;transition:transform .15s ease;}',
    '.dmd-accent:hover{transform:scale(1.08);}',
    '.dmd-accent[aria-pressed="true"]{border-color:var(--dm-fg);box-shadow:0 0 0 2px var(--dm-surface),0 0 0 3px var(--dm-fg);}',

    /* 滑杆 */
    '.dmd-range{display:grid;grid-template-columns:52px 1fr 44px;align-items:center;gap:8px;',
    '  margin-bottom:8px;font-size:12px;color:var(--dm-fg-muted);}',
    '.dmd-range input{width:100%;accent-color:var(--dm-accent);height:16px;}',
    '.dmd-range output{text-align:right;font-variant-numeric:tabular-nums;color:var(--dm-fg);}',

    /* 开关 */
    '.dmd-row{display:flex;align-items:center;justify-content:space-between;gap:10px;',
    '  padding:6px 0;font-size:12px;color:var(--dm-fg);}',
    '.dmd-switch{appearance:none;width:38px;height:22px;border-radius:999px;border:1px solid var(--dm-border);',
    '  background:var(--dm-input-bg);position:relative;cursor:pointer;padding:0;flex:none;',
    '  transition:background .16s ease,border-color .16s ease;}',
    '.dmd-switch::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;',
    '  border-radius:50%;background:var(--dm-fg-muted);transition:transform .16s ease,background .16s ease;}',
    '.dmd-switch[aria-checked="true"]{background:var(--dm-accent);border-color:transparent;}',
    '.dmd-switch[aria-checked="true"]::after{transform:translateX(16px);background:var(--dm-accent-fg);}',

    /* 底部 */
    '.dmd-foot{display:flex;gap:8px;padding:10px 16px 14px;border-top:1px solid var(--dm-border);}',
    '.dmd-foot .dmd-btn{flex:1;text-align:center;}',

    /* 轻提示 */
    '.dmd-toast{position:fixed;left:50%;bottom:32px;transform:translate(-50%,8px);z-index:2147483200;',
    '  padding:8px 14px;border-radius:999px;font-size:12px;background:var(--dm-fg);color:var(--dm-bg);',
    '  opacity:0;pointer-events:none;transition:opacity .18s ease,transform .18s ease;}',
    '.dmd-toast.dmd-show{opacity:1;transform:translate(-50%,0);}',

    '@media (prefers-reduced-motion: reduce){',
    '  .dmd-panel.dmd-open{animation:none;}',
    '  .dmd-launcher,.dmd-preset,.dmd-accent,.dmd-toast{transition:none;}',
    '}'
  ].join('\n');

  var PANEL_TEMPLATE = [
    '<button class="dmd-launcher" type="button" aria-label="深色模式设置" aria-expanded="false" data-dmd-launcher>',
    '  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">',
    '    <circle cx="12" cy="12" r="4.2"/><path d="M12 2.6v2M12 19.4v2M2.6 12h2M19.4 12h2M5.4 5.4l1.4 1.4M17.2 17.2l1.4 1.4M18.6 5.4l-1.4 1.4M6.8 17.2l-1.4 1.4"/>',
    '  </svg>',
    '</button>',
    '<section class="dmd-panel" role="dialog" aria-label="深色模式设置" aria-modal="false">',
    '  <header class="dmd-head">',
    '    <div class="dmd-title">深色模式<small>v' + VERSION + '</small></div>',
    '    <button class="dmd-icon" type="button" aria-label="关闭" data-dmd-close>&#10005;</button>',
    '  </header>',
    '  <div class="dmd-body">',
    '    <div class="dmd-sec">',
    '      <h3>模式</h3>',
    '      <div class="dmd-seg" role="group" aria-label="显示模式">',
    '        <button type="button" data-dmd-mode="light">浅色</button>',
    '        <button type="button" data-dmd-mode="dark">深色</button>',
    '        <button type="button" data-dmd-mode="system">跟随系统</button>',
    '        <button type="button" data-dmd-mode="schedule">定时</button>',
    '      </div>',
    '      <p class="dmd-hint" data-dmd-hint></p>',
    '    </div>',
    '    <div class="dmd-sec">',
    '      <h3>定时时段</h3>',
    '      <div class="dmd-time">',
    '        <label>开始 <input type="time" data-dmd-time="start" step="60"></label>',
    '        <span>—</span>',
    '        <label>结束 <input type="time" data-dmd-time="end" step="60"></label>',
    '      </div>',
    '    </div>',
    '    <div class="dmd-sec">',
    '      <h3>深色配色</h3>',
    '      <div class="dmd-presets" data-dmd-presets></div>',
    '    </div>',
    '    <div class="dmd-sec">',
    '      <h3>强调色</h3>',
    '      <div class="dmd-accents" data-dmd-accents></div>',
    '    </div>',
    '    <div class="dmd-sec">',
    '      <h3>显示微调</h3>',
    '      <div class="dmd-range"><span>亮度</span><input type="range" min="80" max="120" step="1" data-dmd-range="brightness"><output data-dmd-out="brightness"></output></div>',
    '      <div class="dmd-range"><span>对比度</span><input type="range" min="90" max="130" step="1" data-dmd-range="contrast"><output data-dmd-out="contrast"></output></div>',
    '      <div class="dmd-range"><span>护眼</span><input type="range" min="0" max="40" step="1" data-dmd-range="warmth"><output data-dmd-out="warmth"></output></div>',
    '    </div>',
    '    <div class="dmd-sec">',
    '      <h3>高级</h3>',
    '      <div class="dmd-row"><span>侧栏加深一档</span><button class="dmd-switch" type="button" role="switch" data-dmd-switch="sidebarDeep"></button></div>',
    '      <div class="dmd-row"><span>图片与媒体自动降亮</span><button class="dmd-switch" type="button" role="switch" data-dmd-switch="dimMedia"></button></div>',
    '      <div class="dmd-row"><span>小字提高对比度</span><button class="dmd-switch" type="button" role="switch" data-dmd-switch="boostText"></button></div>',
    '    </div>',
    '  </div>',
    '  <footer class="dmd-foot">',
    '    <button class="dmd-btn" type="button" data-dmd-reset>重置为默认</button>',
    '    <button class="dmd-btn" type="button" data-dmd-copy>复制配置</button>',
    '  </footer>',
    '</section>',
    '<div class="dmd-toast" role="status" aria-live="polite" data-dmd-toast></div>'
  ].join('\n');

  /* ------------------------------------------------------------------ *
   * 存储
   * ------------------------------------------------------------------ */

  function readStored(key) {
    try {
      var s = global.localStorage && global.localStorage.getItem(key);
      if (!s) return null;
      return JSON.parse(s);
    } catch (e) {
      return null;
    }
  }

  function writeStored(key, cfg) {
    try {
      if (global.localStorage) global.localStorage.setItem(key, JSON.stringify(cfg));
    } catch (e) { /* 隐私模式 / 配额满，忽略 */ }
  }

  /* ------------------------------------------------------------------ *
   * 环境适配
   * ------------------------------------------------------------------ */

  var mediaQuery = null;

  function getMediaQuery() {
    if (mediaQuery || typeof global.matchMedia !== 'function') return mediaQuery;
    try { mediaQuery = global.matchMedia('(prefers-color-scheme: dark)'); } catch (e) { mediaQuery = null; }
    return mediaQuery;
  }

  function systemPrefersDark() {
    var mq = getMediaQuery();
    return !!(mq && mq.matches);
  }

  function injectStyles() {
    if (typeof document === 'undefined') return;
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  /* ------------------------------------------------------------------ *
   * 应用令牌与属性
   * ------------------------------------------------------------------ */

  function applyAttributes(root, cfg, theme) {
    root.setAttribute('data-dm-theme', theme);
    root.setAttribute('data-dm-preset', cfg.preset);
    root.setAttribute('data-dm-sidebar', cfg.sidebarDeep ? 'deep' : 'normal');
    root.setAttribute('data-dm-dim-media', cfg.dimMedia ? 'on' : 'off');
    root.setAttribute('data-dm-boost-text', cfg.boostText ? 'on' : 'off');

    var accent = findAccent(cfg.accent) || ACCENTS[0];
    root.style.setProperty('--dm-accent', accent.value);
    root.style.setProperty('--dm-accent-soft', rgbaOf(accent.value, 0.16));
    root.style.setProperty('--dm-accent-fg', pickOnColor(accent.value));
    root.style.setProperty('--dm-bubble-user', rgbaOf(accent.value, theme === 'dark' ? 0.22 : 0.12));
  }

  /* ------------------------------------------------------------------ *
   * 实例
   * ------------------------------------------------------------------ */

  var instance = null;

  function createInstance(cfg, opts, root, storageKey) {
    var self = {};
    var config = cfg;
    var theme = 'light';
    var panelEl = null;
    var launcherEl = null;
    var toastEl = null;
    var warmthEl = null;
    var panelOpen = false;
    var subscribers = [];
    var scheduleTimer = null;
    var toastTimer = null;
    var destroyed = false;

    function emit() {
      var detail = { theme: theme, config: cloneConfig() };
      for (var i = 0; i < subscribers.length; i++) {
        try { subscribers[i](detail); } catch (e) { /* 订阅方异常不影响主流程 */ }
      }
      if (typeof global.CustomEvent === 'function' && document.dispatchEvent) {
        document.dispatchEvent(new global.CustomEvent(EVENT_NAME, { detail: detail }));
      }
    }

    function cloneConfig() {
      return {
        mode: config.mode, preset: config.preset, accent: config.accent,
        brightness: config.brightness, contrast: config.contrast, warmth: config.warmth,
        schedule: { start: config.schedule.start, end: config.schedule.end },
        sidebarDeep: config.sidebarDeep, dimMedia: config.dimMedia, boostText: config.boostText
      };
    }

    function currentTheme() {
      return resolveTheme(config, { systemDark: systemPrefersDark() });
    }

    function applyAdjust() {
      var target = opts.adjustTarget;
      if (target === false) return;
      target = target || (typeof document !== 'undefined' ? document.body : null);
      if (!target || !target.style) return;
      var b = config.brightness, c = config.contrast;
      target.style.filter = (b !== 1 || c !== 1) ? 'brightness(' + b + ') contrast(' + c + ')' : '';
    }

    function applyWarmth() {
      if (typeof document === 'undefined') return;
      if (!warmthEl) {
        warmthEl = document.createElement('div');
        warmthEl.className = 'dmd-warmth';
        (document.body || document.documentElement).appendChild(warmthEl);
      }
      warmthEl.style.opacity = String(config.warmth);
    }

    function apply(persist) {
      theme = currentTheme();
      applyAttributes(root, config, theme);
      applyAdjust();
      applyWarmth();
      if (persist !== false && opts.persist !== false) writeStored(storageKey, cloneConfig());
      syncPanel();
      emit();
    }

    /* ---------------- 面板 ---------------- */

    function buildPanel() {
      if (typeof document === 'undefined' || opts.panel === false) return;
      if (panelEl) return;

      var host = document.createElement('div');
      host.className = 'dmd-root';
      host.innerHTML = PANEL_TEMPLATE;

      // 预设与强调色按钮按数据生成
      var presetBox = host.querySelector('[data-dmd-presets]');
      for (var i = 0; i < PRESETS.length; i++) {
        var p = PRESETS[i];
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'dmd-preset';
        btn.setAttribute('data-dmd-preset', p.id);
        btn.setAttribute('aria-pressed', 'false');
        btn.innerHTML =
          '<span class="dmd-swatch" style="background:' + p.bg + '">' +
          '<i style="background:' + p.bg + '"></i>' +
          '<i style="background:' + p.surface + '"></i></span>' +
          '<span>' + p.label + '</span>';
        presetBox.appendChild(btn);
      }

      var accentBox = host.querySelector('[data-dmd-accents]');
      for (var j = 0; j < ACCENTS.length; j++) {
        var a = ACCENTS[j];
        var ab = document.createElement('button');
        ab.type = 'button';
        ab.className = 'dmd-accent';
        ab.setAttribute('data-dmd-accent', a.id);
        ab.setAttribute('aria-pressed', 'false');
        ab.setAttribute('aria-label', a.label);
        ab.setAttribute('title', a.label);
        ab.style.background = a.value;
        accentBox.appendChild(ab);
      }

      (document.body || document.documentElement).appendChild(host);

      panelEl = host.querySelector('.dmd-panel');
      launcherEl = host.querySelector('[data-dmd-launcher]');
      toastEl = host.querySelector('[data-dmd-toast]');
      host.addEventListener('click', onPanelClick);
      host.addEventListener('input', onPanelInput);
      host.addEventListener('change', onPanelInput);
      panelHost = host;
    }

    var panelHost = null;

    function onPanelClick(e) {
      var t = e.target;
      var modeBtn = closest(t, '[data-dmd-mode]');
      if (modeBtn) { self.setMode(modeBtn.getAttribute('data-dmd-mode'), true); return; }
      var presetBtn = closest(t, '[data-dmd-preset]');
      if (presetBtn) { self.setPreset(presetBtn.getAttribute('data-dmd-preset'), true); return; }
      var accentBtn = closest(t, '[data-dmd-accent]');
      if (accentBtn) { self.setAccent(accentBtn.getAttribute('data-dmd-accent'), true); return; }
      var sw = closest(t, '[data-dmd-switch]');
      if (sw) {
        var key = sw.getAttribute('data-dmd-switch');
        self.setToggle(key, !config[key], true);
        return;
      }
      if (closest(t, '[data-dmd-launcher]')) { self.togglePanel(); return; }
      if (closest(t, '[data-dmd-close]')) { self.closePanel(); return; }
      if (closest(t, '[data-dmd-reset]')) {
        self.reset(true);
        toast('已恢复默认设置');
        return;
      }
      if (closest(t, '[data-dmd-copy]')) {
        copyConfig();
        return;
      }
    }

    function onPanelInput(e) {
      var t = e.target;
      if (t.hasAttribute && t.hasAttribute('data-dmd-range')) {
        var k = t.getAttribute('data-dmd-range');
        self.setAdjust(k, parseInt(t.value, 10) / 100, true);
        return;
      }
      if (t.hasAttribute && t.hasAttribute('data-dmd-time')) {
        var part = t.getAttribute('data-dmd-time');
        self.setSchedule(part, t.value, true);
      }
    }

    function closest(el, selector) {
      while (el && el !== panelHost) {
        if (el.nodeType === 1 && el.matches && el.matches(selector)) return el;
        el = el.parentNode;
      }
      return null;
    }

    function syncPanel() {
      if (!panelHost || !panelEl) return;
      var i;

      var modeBtns = panelHost.querySelectorAll('[data-dmd-mode]');
      for (i = 0; i < modeBtns.length; i++) {
        modeBtns[i].setAttribute('aria-pressed', modeBtns[i].getAttribute('data-dmd-mode') === config.mode ? 'true' : 'false');
      }

      var presetBtns = panelHost.querySelectorAll('[data-dmd-preset]');
      for (i = 0; i < presetBtns.length; i++) {
        presetBtns[i].setAttribute('aria-pressed', presetBtns[i].getAttribute('data-dmd-preset') === config.preset ? 'true' : 'false');
      }

      var accentBtns = panelHost.querySelectorAll('[data-dmd-accent]');
      for (i = 0; i < accentBtns.length; i++) {
        accentBtns[i].setAttribute('aria-pressed', accentBtns[i].getAttribute('data-dmd-accent') === config.accent ? 'true' : 'false');
      }

      var sws = panelHost.querySelectorAll('[data-dmd-switch]');
      for (i = 0; i < sws.length; i++) {
        var key = sws[i].getAttribute('data-dmd-switch');
        sws[i].setAttribute('aria-checked', config[key] ? 'true' : 'false');
      }

      var ranges = panelHost.querySelectorAll('[data-dmd-range]');
      for (i = 0; i < ranges.length; i++) {
        var rk = ranges[i].getAttribute('data-dmd-range');
        var val = Math.round(config[rk] * 100);
        if (ranges[i].value !== String(val)) ranges[i].value = String(val);
        var out = panelHost.querySelector('[data-dmd-out="' + rk + '"]');
        if (out) out.textContent = val + '%';
      }

      var startInput = panelHost.querySelector('[data-dmd-time="start"]');
      var endInput = panelHost.querySelector('[data-dmd-time="end"]');
      if (startInput && startInput.value !== config.schedule.start) startInput.value = config.schedule.start;
      if (endInput && endInput.value !== config.schedule.end) endInput.value = config.schedule.end;
      if (startInput) startInput.disabled = endInput.disabled = config.mode !== 'schedule';

      var hint = panelHost.querySelector('[data-dmd-hint]');
      if (hint) hint.textContent = hintText();

      if (launcherEl) launcherEl.setAttribute('aria-expanded', panelOpen ? 'true' : 'false');
    }

    function hintText() {
      var sysDark = systemPrefersDark();
      if (config.mode === 'system') {
        return '系统当前偏好：' + (sysDark ? '深色' : '浅色') + '，切换时界面自动跟随';
      }
      if (config.mode === 'schedule') {
        var night = inWindow(config.schedule.start, config.schedule.end, nowMinutesLocal());
        return '夜间时段 ' + config.schedule.start + '–' + config.schedule.end +
          '，当前' + (night ? '处于夜间，已自动切换为深色' : '为白天，使用浅色');
      }
      return '已固定为' + (config.mode === 'dark' ? '深色' : '浅色') + '，不受系统与时间影响';
    }

    function toast(msg) {
      if (!toastEl) return;
      toastEl.textContent = msg;
      toastEl.classList.add('dmd-show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { toastEl.classList.remove('dmd-show'); }, 1800);
    }

    function copyConfig() {
      var text = JSON.stringify(cloneConfig(), null, 2);
      var done = function () { toast('配置 JSON 已复制'); };
      var fail = function () {
        toast('复制失败，配置已输出到控制台');
        if (global.console) global.console.log('[dumate-dark-mode] 当前配置：\n' + text);
      };
      try {
        if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
          global.navigator.clipboard.writeText(text).then(done, fail);
        } else {
          fail();
        }
      } catch (e) {
        fail();
      }
    }

    /* ---------------- 定时 / 系统监听 ---------------- */

    function startScheduleTimer() {
      stopScheduleTimer();
      if (config.mode !== 'schedule') return;
      scheduleTimer = setInterval(function () {
        var next = currentTheme();
        if (next !== theme) apply(true);
        else syncPanel();
      }, 30000);
    }

    function stopScheduleTimer() {
      if (scheduleTimer) { clearInterval(scheduleTimer); scheduleTimer = null; }
    }

    function onSystemChange() {
      if (config.mode === 'system') apply(true);
      else syncPanel();
    }

    function onVisibility() {
      if (config.mode === 'schedule' && !document.hidden) {
        var next = currentTheme();
        if (next !== theme) apply(true);
        else syncPanel();
      }
    }

    function onKeydown(e) {
      if (e.key === 'Escape' && panelOpen) self.closePanel();
    }

    /* ---------------- 公开方法 ---------------- */

    self.setMode = function (mode, persist) {
      if (MODES.indexOf(mode) < 0) return self;
      config.mode = mode;
      apply(persist);
      startScheduleTimer();
      if (persist) toast('模式：' + ({ light: '浅色', dark: '深色', system: '跟随系统', schedule: '定时' }[mode]));
      return self;
    };

    self.setPreset = function (id, persist) {
      if (!findPreset(id)) return self;
      config.preset = id;
      apply(persist);
      if (persist) toast('配色：' + findPreset(id).label);
      return self;
    };

    self.setAccent = function (id, persist) {
      if (!findAccent(id)) return self;
      config.accent = id;
      apply(persist);
      return self;
    };

    self.setAdjust = function (key, value, persist) {
      if (key === 'brightness' || key === 'contrast' || key === 'warmth') {
        config = normalizeConfig(mergeConfig(config, makeAdjust(key, value)));
        apply(persist);
      }
      return self;
    };

    function makeAdjust(key, value) {
      var o = {};
      o[key] = value;
      return o;
    }

    self.setSchedule = function (part, value, persist) {
      if (part !== 'start' && part !== 'end') return self;
      if (!isTimeString(value)) return self;
      var sc = { start: config.schedule.start, end: config.schedule.end };
      sc[part] = value;
      config.schedule = normalizeConfig(mergeConfig(config, { schedule: sc })).schedule;
      apply(persist);
      return self;
    };

    self.setToggle = function (key, value, persist) {
      if (key !== 'sidebarDeep' && key !== 'dimMedia' && key !== 'boostText') return self;
      config[key] = !!value;
      apply(persist);
      return self;
    };

    self.setConfig = function (patch, persist) {
      config = normalizeConfig(mergeConfig(config, patch || {}));
      apply(persist);
      startScheduleTimer();
      return self;
    };

    self.reset = function (persist) {
      config = normalizeConfig(mergeConfig(DEFAULT_CONFIG, pickConfigKeys(opts.initialConfig || {})));
      apply(persist);
      startScheduleTimer();
      return self;
    };

    self.apply = function () { apply(true); return self; };
    self.getConfig = function () { return cloneConfig(); };
    self.getTheme = function () { return theme; };

    self.subscribe = function (fn) {
      if (typeof fn !== 'function') return function () {};
      subscribers.push(fn);
      return function () {
        var idx = subscribers.indexOf(fn);
        if (idx >= 0) subscribers.splice(idx, 1);
      };
    };

    self.openPanel = function () {
      if (!panelEl) return self;
      panelOpen = true;
      panelEl.classList.add('dmd-open');
      syncPanel();
      return self;
    };

    self.closePanel = function () {
      if (!panelEl) return self;
      panelOpen = false;
      panelEl.classList.remove('dmd-open');
      syncPanel();
      return self;
    };

    self.togglePanel = function () { return panelOpen ? self.closePanel() : self.openPanel(); };

    self.destroy = function () {
      if (destroyed) return;
      destroyed = true;
      stopScheduleTimer();
      clearTimeout(toastTimer);
      var mq = getMediaQuery();
      if (mq) {
        if (mq.removeEventListener) mq.removeEventListener('change', onSystemChange);
        else if (mq.removeListener) mq.removeListener(onSystemChange);
      }
      document.removeEventListener('keydown', onKeydown);
      document.removeEventListener('visibilitychange', onVisibility);
      if (panelHost && panelHost.parentNode) panelHost.parentNode.removeChild(panelHost);
      if (warmthEl && warmthEl.parentNode) warmthEl.parentNode.removeChild(warmthEl);
      var target = opts.adjustTarget === false ? null : (opts.adjustTarget || document.body);
      if (target && target.style) target.style.filter = '';
      root.removeAttribute('data-dm-theme');
      root.removeAttribute('data-dm-preset');
      root.removeAttribute('data-dm-sidebar');
      root.removeAttribute('data-dm-dim-media');
      root.removeAttribute('data-dm-boost-text');
      instance = null;
    };

    /* ---------------- 初始化 ---------------- */

    injectStyles();
    buildPanel();

    var mq = getMediaQuery();
    if (mq) {
      if (mq.addEventListener) mq.addEventListener('change', onSystemChange);
      else if (mq.addListener) mq.addListener(onSystemChange);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('keydown', onKeydown);
      document.addEventListener('visibilitychange', onVisibility);
    }

    apply(true);
    startScheduleTimer();

    return self;
  }

  /* ------------------------------------------------------------------ *
   * 入口
   * ------------------------------------------------------------------ */

  function init(options) {
    if (typeof document === 'undefined') return null;
    if (instance) return instance;

    var opts = options || {};
    var storageKey = opts.storageKey || STORAGE_KEY;
    var root = opts.target || document.documentElement;

    var stored = opts.persist === false ? null : readStored(storageKey);
    var initial = normalizeConfig(mergeConfig(
      DEFAULT_CONFIG,
      stored || {},
      opts.config || {},
      pickConfigKeys(opts)
    ));

    opts.initialConfig = opts.initialConfig || opts.config || {};
    opts.persist = opts.persist !== false;

    instance = createInstance(initial, opts, root, storageKey);
    return instance;
  }

  /** 在 <head> 里尽早执行，按已存配置先落主题属性，避免首屏闪白 */
  function preflight(options) {
    if (typeof document === 'undefined') return null;
    var opts = options || {};
    var storageKey = opts.storageKey || STORAGE_KEY;
    var cfg = normalizeConfig(mergeConfig(DEFAULT_CONFIG, readStored(storageKey) || {}));
    var root = opts.target || document.documentElement;
    var theme = resolveTheme(cfg, { systemDark: systemPrefersDark() });
    applyAttributes(root, cfg, theme);
    return { theme: theme, config: cfg };
  }

  global.DumateDarkMode = {
    version: VERSION,
    init: init,
    preflight: preflight,
    get instance() { return instance; },
    PRESETS: PRESETS,
    ACCENTS: ACCENTS,
    DEFAULT_CONFIG: DEFAULT_CONFIG,
    util: {
      resolveTheme: resolveTheme,
      normalizeConfig: normalizeConfig,
      inWindow: inWindow,
      timeToMinutes: timeToMinutes,
      formatMinutes: formatMinutes,
      contrastRatio: contrastRatio,
      hexToRgb: hexToRgb,
      pickOnColor: pickOnColor,
      rgbaOf: rgbaOf
    }
  };

  // 打包器环境下也可以直接 import 后取 window.DumateDarkMode
  if (typeof module === 'object' && module && module.exports) {
    module.exports = global.DumateDarkMode;
  }
})(typeof window !== 'undefined' ? window : this);
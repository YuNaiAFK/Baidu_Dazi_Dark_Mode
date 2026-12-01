'use strict';

/**
 * dumate-dark-mode · Electron 主进程模块
 *
 * 职责：
 *   1. 持久化外观配置（userData/dark-mode.json）
 *   2. 把「模式 + 配色」翻译成 Electron 的 nativeTheme.themeSource
 *      —— 这一步决定原生菜单、右键菜单、系统对话框、滚动条是不是深色
 *   3. 同步窗口底色（setBackgroundColor）与标题栏覆盖层配色（titleBarOverlay）
 *   4. 通过 IPC 与渲染进程双向同步，支持定时自动切换
 *
 * 依赖全部由调用方注入（app / ipcMain / nativeTheme / BrowserWindow），
 * 因此可以在没有 Electron 的 Node 环境里用替身对象做行为测试。
 */

const path = require('path');
const fs = require('fs');

const CH = {
  GET: 'ddm:get',
  SET: 'ddm:set',
  TOGGLE: 'ddm:toggle',
  CHANGED: 'ddm:changed'
};

const DEFAULT_CONFIG = {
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

const MODES = ['light', 'dark', 'system', 'schedule'];
const PRESET_IDS = ['graphite', 'oled', 'midnight', 'violet'];

/** 标题栏 / 窗口底色：必须和渲染层令牌一致，否则会出现「窗口边框浅、内容深」的割裂 */
const CHROME_LIGHT = { bg: '#ffffff', symbol: '#17171c' };
const CHROME_DARK = {
  graphite: { bg: '#191a1d', symbol: '#e8e8ee' },
  oled: { bg: '#000000', symbol: '#f2f2f6' },
  midnight: { bg: '#0c141f', symbol: '#e2ecf8' },
  violet: { bg: '#140f1d', symbol: '#ece7f8' }
};

const CONFIG_KEYS = [
  'mode', 'preset', 'accent', 'brightness', 'contrast', 'warmth',
  'schedule', 'sidebarDeep', 'dimMedia', 'boostText'
];

/* ------------------------------------------------------------------ *
 * 纯函数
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
  const p = String(s).split(':');
  return (parseInt(p[0], 10) || 0) * 60 + (parseInt(p[1], 10) || 0);
}

/** 规则与渲染层 dark-mode.js 完全一致：支持跨零点，起止相同视为不启用 */
function inWindow(start, end, nowMinutes) {
  const s = timeToMinutes(start);
  const e = timeToMinutes(end);
  const n = typeof nowMinutes === 'number' ? nowMinutes : nowMinutesLocal();
  if (s === e) return false;
  if (s < e) return n >= s && n < e;
  return n >= s || n < e;
}

function nowMinutesLocal() {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

/**
 * 解析最终生效主题。
 * @param {object} cfg
 * @param {{systemDark:boolean, nowMinutes?:number}} env
 * @returns {'light'|'dark'}
 */
function resolveTheme(cfg, env) {
  env = env || {};
  const mode = cfg && cfg.mode ? cfg.mode : 'system';
  if (mode === 'light') return 'light';
  if (mode === 'dark') return 'dark';
  if (mode === 'schedule') {
    const sc = (cfg && cfg.schedule) || DEFAULT_CONFIG.schedule;
    return inWindow(sc.start, sc.end, env.nowMinutes) ? 'dark' : 'light';
  }
  return env.systemDark ? 'dark' : 'light';
}

/** 模式 → nativeTheme.themeSource；schedule 必须落成显式值，不能交给系统 */
function themeSourceFor(cfg, resolved) {
  if (cfg.mode === 'system') return 'system';
  return resolved === 'dark' ? 'dark' : 'light';
}

function normalizeConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const cfg = {};
  cfg.mode = MODES.indexOf(src.mode) >= 0 ? src.mode : DEFAULT_CONFIG.mode;
  cfg.preset = PRESET_IDS.indexOf(src.preset) >= 0 ? src.preset : DEFAULT_CONFIG.preset;
  cfg.accent = typeof src.accent === 'string' && src.accent ? src.accent : DEFAULT_CONFIG.accent;
  cfg.brightness = Math.round(clamp(src.brightness == null ? 1 : src.brightness, 0.8, 1.2) * 100) / 100;
  cfg.contrast = Math.round(clamp(src.contrast == null ? 1 : src.contrast, 0.9, 1.3) * 100) / 100;
  cfg.warmth = Math.round(clamp(src.warmth == null ? 0 : src.warmth, 0, 0.4) * 100) / 100;
  const sc = src.schedule && typeof src.schedule === 'object' ? src.schedule : {};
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
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  CONFIG_KEYS.forEach((k) => {
    if (Object.prototype.hasOwnProperty.call(obj, k)) out[k] = obj[k];
  });
  return out;
}

/** 当前主题 + 配色对应的窗口外观 */
function chromeFor(theme, preset) {
  if (theme !== 'dark') return CHROME_LIGHT;
  return CHROME_DARK[preset] || CHROME_DARK.graphite;
}

/* ------------------------------------------------------------------ *
 * 主模块
 * ------------------------------------------------------------------ */

/**
 * @param {object} options
 * @param {object} options.app            Electron app
 * @param {object} options.ipcMain        Electron ipcMain
 * @param {object} options.nativeTheme    Electron nativeTheme
 * @param {object} [options.BrowserWindow] Electron BrowserWindow（用于广播；不传则用 options.getWindows）
 * @param {string} [options.userDataPath]  配置文件目录，默认 app.getPath('userData')
 * @param {boolean} [options.titleBarOverlay=true] 是否同步标题栏覆盖层配色
 * @param {number} [options.titleBarHeight] 覆盖层高度，默认沿用窗口自身设置
 */
function createDesktopDarkMode(options) {
  const opts = options || {};
  const { app, ipcMain, nativeTheme, BrowserWindow } = opts;
  const userDataPath = opts.userDataPath || app.getPath('userData');
  const configFile = path.join(userDataPath, 'dark-mode.json');

  let config = loadConfig(configFile);
  let state = { theme: 'light', themeSource: 'system' };
  let scheduleTimer = null;
  let disposed = false;
  const attachedWindows = new Set();

  function systemPrefersDark() {
    return !!(nativeTheme && nativeTheme.shouldUseDarkColors);
  }

  function computeTheme() {
    return resolveTheme(config, { systemDark: systemPrefersDark(), nowMinutes: nowMinutesLocal() });
  }

  function loadConfig(file) {
    try {
      const raw = fs.readFileSync(file, 'utf8');
      return normalizeConfig(JSON.parse(raw));
    } catch (e) {
      return normalizeConfig(DEFAULT_CONFIG);
    }
  }

  function saveConfig(cfg) {
    try {
      fs.mkdirSync(path.dirname(configFile), { recursive: true });
      fs.writeFileSync(configFile, JSON.stringify(cfg, null, 2), 'utf8');
    } catch (e) {
      // 磁盘只读 / 权限不足时不影响本次会话，只是下次启动会丢配置
    }
  }

  function getWindows() {
    if (typeof opts.getWindows === 'function') return opts.getWindows();
    if (BrowserWindow && typeof BrowserWindow.getAllWindows === 'function') return BrowserWindow.getAllWindows();
    return Array.from(attachedWindows);
  }

  /** 把当前主题落到某个窗口：底色 + 标题栏覆盖层 */
  function applyWindowChrome(win) {
    if (!win || win.isDestroyed && win.isDestroyed()) return;
    const chrome = chromeFor(state.theme, config.preset);
    try {
      if (typeof win.setBackgroundColor === 'function') win.setBackgroundColor(chrome.bg);
    } catch (e) { /* 部分平台/旧版本不支持 */ }
    if (opts.titleBarOverlay === false) return;
    try {
      if (typeof win.setTitleBarOverlay === 'function') {
        const overlay = { color: chrome.bg, symbolColor: chrome.symbol };
        if (typeof opts.titleBarHeight === 'number') overlay.height = opts.titleBarHeight;
        win.setTitleBarOverlay(overlay);
      }
    } catch (e) {
      // 窗口没有用 titleBarStyle:'hidden' + titleBarOverlay 时调用会抛错，忽略即可
    }
  }

  function broadcast() {
    const payload = { theme: state.theme, config: clone(config) };
    getWindows().forEach((win) => {
      try {
        if (win && win.webContents && !(win.isDestroyed && win.isDestroyed())) {
          win.webContents.send(CH.CHANGED, payload);
        }
      } catch (e) { /* 窗口正在销毁 */ }
    });
  }

  /** 重算主题 → 写 nativeTheme → 刷窗口外观 → 通知渲染层；persist 为 true 时落盘 */
  function apply(persist) {
    if (disposed) return api;
    state.theme = computeTheme();
    state.themeSource = themeSourceFor(config, state.theme);
    try {
      if (nativeTheme) nativeTheme.themeSource = state.themeSource;
    } catch (e) { /* 极少数平台只读 */ }
    getWindows().forEach(applyWindowChrome);
    if (persist !== false) saveConfig(config);
    broadcast();
    syncTimer();
    return api;
  }

  function syncTimer() {
    if (scheduleTimer) { clearInterval(scheduleTimer); scheduleTimer = null; }
    if (config.mode !== 'schedule' || disposed) return;
    // 每 30 秒检查一次是否跨过时段边界；定时器精度足够，不必按秒
    scheduleTimer = setInterval(() => {
      if (computeTheme() !== state.theme) apply(true);
    }, 30000);
    if (scheduleTimer.unref) scheduleTimer.unref();
  }

  function clone(cfg) {
    return {
      mode: cfg.mode, preset: cfg.preset, accent: cfg.accent,
      brightness: cfg.brightness, contrast: cfg.contrast, warmth: cfg.warmth,
      schedule: { start: cfg.schedule.start, end: cfg.schedule.end },
      sidebarDeep: cfg.sidebarDeep, dimMedia: cfg.dimMedia, boostText: cfg.boostText
    };
  }

  const api = {
    CHANNELS: CH,

    /** 注册 IPC 监听与系统主题监听；app 就绪后调用一次 */
    attach() {
      if (ipcMain) {
        if (typeof ipcMain.handle === 'function') {
          ipcMain.handle(CH.GET, () => ({ theme: state.theme, themeSource: state.themeSource, config: clone(config) }));
          ipcMain.handle(CH.TOGGLE, () => {
            api.setConfig({ mode: state.theme === 'dark' ? 'light' : 'dark' });
            return { theme: state.theme, config: clone(config) };
          });
        }
        if (typeof ipcMain.on === 'function') {
          ipcMain.on(CH.SET, (_event, patch) => {
            api.setConfig(patch || {});
          });
        }
      }
      if (nativeTheme && typeof nativeTheme.on === 'function') {
        // 系统主题变化：只有 system 模式需要跟着动，其它模式由用户/定时决定
        nativeTheme.on('updated', () => {
          if (config.mode === 'system') apply(false);
        });
      }
      return apply(false);
    },

    /** 新窗口创建后立刻调用：在 show 之前把底色和标题栏刷成当前主题 */
    attachWindow(win) {
      if (!win) return api;
      attachedWindows.add(win);
      applyWindowChrome(win);
      if (typeof win.once === 'function') {
        win.once('closed', () => attachedWindows.delete(win));
      }
      return api;
    },

    /** 合并式更新配置并立即生效 */
    setConfig(patch) {
      config = normalizeConfig(Object.assign({}, config, pickConfigKeys(patch || {})));
      return apply(true);
    },

    /** 手动重算，例如系统主题变了或从睡眠恢复 */
    refresh() { return apply(false); },

    /** 托盘菜单/全局快捷键用的反色切换 */
    toggle() {
      return api.setConfig({ mode: state.theme === 'dark' ? 'light' : 'dark' });
    },

    /** 窗口创建时用它当 backgroundColor，避免首帧白闪 */
    getWindowBackground() {
      return chromeFor(state.theme, config.preset).bg;
    },

    /** 创建 BrowserWindow 时可直接展开成 titleBarOverlay 参数 */
    getTitleBarOverlay() {
      const chrome = chromeFor(state.theme, config.preset);
      const overlay = { color: chrome.bg, symbolColor: chrome.symbol };
      if (typeof opts.titleBarHeight === 'number') overlay.height = opts.titleBarHeight;
      return overlay;
    },

    getConfig() { return clone(config); },
    getTheme() { return state.theme; },
    getState() { return { theme: state.theme, themeSource: state.themeSource, config: clone(config) }; },

    /** 退出前清理定时器与监听 */
    dispose() {
      disposed = true;
      if (scheduleTimer) { clearInterval(scheduleTimer); scheduleTimer = null; }
      attachedWindows.clear();
    }
  };

  return api;
}

module.exports = {
  createDesktopDarkMode,
  // 纯函数一并导出，便于单元测试与复用
  resolveTheme,
  themeSourceFor,
  normalizeConfig,
  inWindow,
  timeToMinutes,
  chromeFor,
  DEFAULT_CONFIG,
  CHROME_LIGHT,
  CHROME_DARK
};
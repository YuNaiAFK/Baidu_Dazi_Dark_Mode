/**
 * dumate-dark-mode · 渲染进程桥
 *
 * 作用：把浏览器里那套插件（dark-mode.js）接到主进程，
 *      让「面板里改一次」=「磁盘里存一次」=「原生菜单/标题栏也变一次」。
 *
 * 用法（在 dark-mode.js 之后引入）：
 *
 *   const dm = DumateDarkMode.init({ mode: 'system' });
 *   DumateDarkBridge.attachRenderer(dm, window.desktopTheme);
 *
 * 没有 Electron 预加载（纯浏览器打开）时 window.desktopTheme 为 undefined，
 * attachRenderer 会静默跳过，插件照常工作，只是不落盘到主进程。
 */
(function (global) {
  'use strict';

  function noop() {}

  /**
   * @param {object} dm      DumateDarkMode.init() 的实例
   * @param {object} bridge  window.desktopTheme（由 preload 注入）
   * @param {object} [opts]  { debounce: 80 }
   * @returns {function}     解绑函数
   */
  function attachRenderer(dm, bridge, opts) {
    if (!dm || !bridge || typeof bridge.set !== 'function') return noop;
    var wait = (opts && opts.debounce) || 80;

    var applyingRemote = false;   // 防止「主进程广播 → 本地应用 → 又写回主进程」回环
    var pushTimer = null;
    var pending = null;

    // 1) 启动：把主进程里的存档灌进来（主进程是唯一真源）
    if (typeof bridge.get === 'function') {
      Promise.resolve(bridge.get()).then(function (res) {
        if (res && res.config) {
          applyingRemote = true;
          try { dm.setConfig(res.config); } finally { applyingRemote = false; }
        }
      }).catch(noop);
    }

    // 2) 本地改动（面板点击、滑杆、外部 API）→ 防抖后推给主进程
    var unsubscribe = dm.subscribe(function (detail) {
      if (applyingRemote) return;
      pending = detail.config;
      if (pushTimer) clearTimeout(pushTimer);
      pushTimer = setTimeout(function () {
        pushTimer = null;
        var payload = pending;
        pending = null;
        if (!payload) return;
        try { bridge.set(payload); } catch (e) { /* 主进程已退出 */ }
      }, wait);
    });

    // 3) 主进程侧变化（系统主题切换、托盘菜单、定时切换）→ 只应用，不回写
    var offRemote = noop;
    if (typeof bridge.onChanged === 'function') {
      offRemote = bridge.onChanged(function (payload) {
        if (!payload || !payload.config) return;
        applyingRemote = true;
        try { dm.setConfig(payload.config); } finally { applyingRemote = false; }
      });
    }

    return function detach() {
      unsubscribe();
      offRemote();
      if (pushTimer) clearTimeout(pushTimer);
    };
  }

  global.DumateDarkBridge = { attachRenderer: attachRenderer };
})(typeof window !== 'undefined' ? window : this);
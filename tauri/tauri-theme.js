/**
 * dumate-dark-mode · Tauri 适配
 *
 * Tauri 的窗口本身有「原生主题」概念：设为 dark 之后，
 * Windows 的标题栏按钮、macOS 的标题栏、系统对话框都会跟着变，
 * 这一层是纯 CSS 做不到的，必须调用窗口 API。
 *
 * Tauri 2.x：
 *   import { getCurrentWindow } from '@tauri-apps/api/window';
 *   const win = getCurrentWindow();
 *
 * Tauri 1.x：
 *   import { appWindow } from '@tauri-apps/api/window';
 *
 * 用法：
 *   import { createTauriThemeSync } from './tauri-theme.js';
 *   const sync = createTauriThemeSync(getCurrentWindow);
 *   const dm = DumateDarkMode.init({ mode: 'system' });
 *   dm.subscribe(({ theme }) => sync.apply(theme));
 *   sync.apply(dm.getTheme());   // 启动时先同步一次
 */

export function createTauriThemeSync(getCurrentWindow) {
  let lastApplied = null;
  let win = null;

  function getWindow() {
    if (win) return win;
    try {
      win = getCurrentWindow();
    } catch (e) {
      win = null;
    }
    return win;
  }

  /**
   * @param {'light'|'dark'} theme 解析后的主题；传 null 表示交还给系统
   */
  function apply(theme) {
    const target = theme === 'dark' ? 'dark' : theme === 'light' ? 'light' : null;
    if (target === lastApplied) return Promise.resolve();
    lastApplied = target;

    const w = getWindow();
    if (!w || typeof w.setTheme !== 'function') return Promise.resolve();

    return Promise.resolve(w.setTheme(target)).catch(() => {
      // 窗口未就绪或平台不支持时静默降级：CSS 层仍然生效
      lastApplied = null;
    });
  }

  return { apply };
}

/**
 * tauri.conf.json 里也可以给窗口指定默认主题，避免首帧偏白：
 *
 *   {
 *     "app": {
 *       "windows": [
 *         { "title": "搭子", "width": 1180, "height": 780, "theme": "Dark" }
 *       ]
 *     }
 *   }
 *
 * 另外 Windows 上若要自定义标题栏配色，需在 conf 里设置
 * "decorations": false，再自行用 HTML/CSS 画标题栏（用 --dm-bg 令牌）。
 */
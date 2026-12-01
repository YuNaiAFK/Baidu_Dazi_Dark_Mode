'use strict';

/**
 * dumate-dark-mode · Electron 预加载脚本
 *
 * 只暴露三个方法，渲染进程拿不到 ipcRenderer 本体：
 *   desktopTheme.get()          → { theme, themeSource, config }
 *   desktopTheme.set(patch)     → void（合并式更新，主进程负责落盘与广播）
 *   desktopTheme.toggle()       → { theme, config }
 *   desktopTheme.onChanged(fn)  → 返回取消订阅函数
 */

const { contextBridge, ipcRenderer } = require('electron');

const CH = {
  GET: 'ddm:get',
  SET: 'ddm:set',
  TOGGLE: 'ddm:toggle',
  CHANGED: 'ddm:changed'
};

contextBridge.exposeInMainWorld('desktopTheme', {
  available: true,

  get() {
    return ipcRenderer.invoke(CH.GET);
  },

  set(patch) {
    ipcRenderer.send(CH.SET, patch);
  },

  toggle() {
    return ipcRenderer.invoke(CH.TOGGLE);
  },

  onChanged(callback) {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on(CH.CHANGED, handler);
    return () => ipcRenderer.removeListener(CH.CHANGED, handler);
  }
});
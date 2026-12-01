'use strict';

/**
 * dumate-dark-mode · Electron 主进程接入示例
 *
 * 三个关键点，缺一个就会出问题：
 *   1. backgroundColor 用 ddm.getWindowBackground() —— 首帧就是深色，不白闪
 *   2. show: false + ready-to-show 再显示 —— 避免渲染完成前的空白窗口
 *   3. attachWindow(win) —— 把 titleBarOverlay 的底色和符号色刷成当前主题
 */

const path = require('path');
const { app, BrowserWindow, ipcMain, nativeTheme, Tray, Menu } = require('electron');
const { createDesktopDarkMode } = require('./dark-mode-main');

let mainWindow = null;
let tray = null;

const ddm = createDesktopDarkMode({
  app,
  ipcMain,
  nativeTheme,
  BrowserWindow,
  titleBarOverlay: true,   // 用系统覆盖层标题栏时保持 true
  titleBarHeight: 40
});

function createWindow() {
  const overlay = ddm.getTitleBarOverlay();

  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 880,
    minHeight: 560,
    show: false,
    backgroundColor: ddm.getWindowBackground(),
    // Windows / Linux：隐藏原生标题栏，用系统绘制按钮 + 自定义配色
    titleBarStyle: 'hidden',
    titleBarOverlay: overlay,
    // macOS：同理，内容延伸到标题栏区域
    trafficLightPosition: { x: 16, y: 14 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  ddm.attachWindow(mainWindow);

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.loadFile(path.join(__dirname, '..', 'demo.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  ddm.attach();          // 注册 IPC + 系统主题监听，并按存档先落一次主题
  createWindow();

  // 托盘里放一个「深色 / 浅色」快捷切换
  try {
    tray = new Tray(nativeTheme.shouldUseDarkColors ? '' : '');
    tray.setToolTip('外观');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '切换深浅色', click: () => ddm.toggle() },
      { type: 'separator' },
      { label: '强制深色', click: () => ddm.setConfig({ mode: 'dark' }) },
      { label: '强制浅色', click: () => ddm.setConfig({ mode: 'light' }) },
      { label: '跟随系统', click: () => ddm.setConfig({ mode: 'system' }) },
      { label: '退出', click: () => app.quit() }
    ]));
  } catch (e) {
    // 没有托盘图标资源时跳过，不影响主流程
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => ddm.dispose());
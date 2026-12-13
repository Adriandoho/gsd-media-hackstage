import { app, BrowserWindow, dialog, protocol, session, shell } from 'electron';
import { join, resolve } from 'node:path';
import { serve } from './protocol.mjs';
import { launchWorker } from './worker.mjs';
import { BriefCodex } from './codex.mjs';

// A stable origin keeps the existing project and job record across restarts.
protocol.registerSchemesAsPrivileged([{
  scheme: 'gsd',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
}]);

let window;
let worker;
let codex;
let quitting = false;

async function start() {
  // Development runs from desktop/build. The local bundle is under
  // desktop/dist/GSD Media-darwin-<arch>/GSD Media.app/Contents/Resources.
  const root = app.isPackaged
    ? resolve(process.resourcesPath, '../../../../../..')
    : resolve(app.getAppPath(), '../..');
  const projects = join(app.getPath('userData'), 'projects');
  worker = await launchWorker(root, projects, () => {
    if (quitting) return;
    dialog.showErrorBox('GSD Media', 'Motorul local s-a oprit. Redeschide aplicația pentru a relua proiectul.');
    app.quit();
  });
  if (quitting) return;
  const local = session.defaultSession;
  local.setPermissionCheckHandler(() => false);
  local.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  codex = new BriefCodex(app.getPath('userData'), worker.socketPath, (url) => shell.openExternal(url));
  local.protocol.handle('gsd', (request) => serve(worker.socketPath, request, codex));
  window = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1180, minHeight: 600, useContentSize: true,
    title: 'GSD Media', backgroundColor: '#141516', show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.once('ready-to-show', () => window.show());
  await window.loadURL('gsd://app/');
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.on('window-all-closed', () => app.quit());
  const startup = app.whenReady().then(start);
  app.on('before-quit', (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    codex?.close();
    startup.catch(() => {}).then(() => worker?.stop()).finally(() => app.quit());
  });
  startup.catch(() => {
    if (quitting) return;
    dialog.showErrorBox('GSD Media', 'Pornirea a eșuat. Verifică instalarea locală a motorului, FFmpeg și ffprobe.');
    app.quit();
  });
}

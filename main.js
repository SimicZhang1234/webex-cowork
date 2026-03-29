const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { FileStore } = require('./src/file-store');
const { AgentService } = require('./src/agent-service');
const { browserSessions } = require('./src/browser-session');
const { createAppLogger } = require('./src/logger');
const { detectLocalProxyUrl } = require('./src/proxy-utils');

const projectRoot = __dirname;
const defaultDataDir = app.isPackaged ? app.getPath('userData') : path.join(projectRoot, 'user-data');
const configuredDataDir = process.env.WEBEX_COWORK_DATA_DIR
  ? path.resolve(process.env.WEBEX_COWORK_DATA_DIR)
  : defaultDataDir;

app.setPath('userData', configuredDataDir);
app.setName('Webex Cowork');
if (process.platform === 'win32') {
  app.setAppUserModelId('com.webexcowork.app');
}

const logger = createAppLogger({
  dataDir: configuredDataDir
});
logger.installConsoleCapture();
logger.installProcessHandlers();
const mainLogger = logger.child('MAIN');
const windowLogger = logger.child('WINDOW');
const ipcLogger = logger.child('IPC');
mainLogger.info('Webex Cowork booting.', {
  pid: process.pid,
  packaged: app.isPackaged,
  platform: process.platform,
  dataDir: configuredDataDir,
  logFilePath: logger.filePath
});

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  mainLogger.warn('A second instance tried to start without the single-instance lock.');
  app.quit();
}

let mainWindow = null;
let splashWindow = null;
let approvalRequestState = null;
const shouldUseEmbeddedSplash = !app.isPackaged || process.platform !== 'win32';
const shouldShowMainWindowImmediately = app.isPackaged && process.platform === 'win32';

const store = new FileStore({
  dataDir: configuredDataDir,
  defaultAllowedRoot: projectRoot
});

function attachWindowLogging(targetWindow, windowName) {
  const scopedLogger = logger.child(windowName.toUpperCase());

  targetWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    logger.logRendererMessage({
      level,
      message,
      line,
      sourceId,
      window: windowName
    });
  });

  targetWindow.webContents.on('render-process-gone', (_event, details) => {
    scopedLogger.error('Render process exited unexpectedly.', details);
  });

  targetWindow.webContents.on('did-finish-load', () => {
    scopedLogger.info('Window finished loading.');
  });

  targetWindow.on('unresponsive', () => {
    scopedLogger.warn('Window became unresponsive.');
  });

  targetWindow.on('responsive', () => {
    scopedLogger.info('Window is responsive again.');
  });
}

function broadcast(event) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send('app:event', event);
}

function requestApproval(payload) {
  return new Promise((resolve) => {
    approvalRequestState = {
      threadId: payload.threadId,
      resolve
    };
    broadcast({ type: 'approval-request', payload });
  });
}

function cancelPendingApproval(threadId) {
  if (!approvalRequestState) {
    return false;
  }

  if (threadId && approvalRequestState.threadId !== threadId) {
    return false;
  }

  const { resolve } = approvalRequestState;
  approvalRequestState = null;
  resolve({ approved: false, cancelled: true, scope: 'once' });
  broadcast({ type: 'approval-cleared' });
  return true;
}

const agentService = new AgentService({
  store,
  projectRoot,
  requestApproval,
  cancelPendingApproval,
  notify: broadcast,
  logger: logger.child('AGENT')
});

async function createMainWindow() {
  const appIconPath = path.join(projectRoot, 'build', 'icon.png');
  mainLogger.info('Creating application windows.', {
    shouldUseEmbeddedSplash,
    shouldShowMainWindowImmediately
  });
  if (shouldUseEmbeddedSplash) {
    splashWindow = new BrowserWindow({
      width: 440,
      height: 320,
      minWidth: 440,
      minHeight: 320,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      frame: false,
      show: true,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: '#efe5d7',
      title: 'Webex Cowork',
      icon: appIconPath,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false
      }
    });
    splashWindow.on('closed', () => {
      windowLogger.info('Splash window closed.');
      splashWindow = null;
    });
    attachWindowLogging(splashWindow, 'splash');
  }

  mainWindow = new BrowserWindow({
    width: 1520,
    height: 940,
    minWidth: 1180,
    minHeight: 760,
    show: shouldShowMainWindowImmediately,
    backgroundColor: '#f4efe7',
    title: 'Webex Cowork',
    icon: appIconPath,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });
  attachWindowLogging(mainWindow, 'main-window');

  const closeSplash = () => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      windowLogger.info('Closing splash window.');
      splashWindow.close();
    }
    splashWindow = null;
  };

  mainWindow.once('ready-to-show', () => {
    windowLogger.info('Main window is ready to show.');
    closeSplash();
    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }
    if (!mainWindow.isVisible()) {
      mainWindow.show();
    }
    mainWindow.focus();
  });

  mainWindow.webContents.once('did-fail-load', () => {
    windowLogger.error('Main window failed to load the renderer.');
    closeSplash();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  mainWindow.on('closed', () => {
    windowLogger.info('Main window closed.');
    closeSplash();
    mainWindow = null;
  });

  const loadTasks = [mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'))];
  if (splashWindow) {
    loadTasks.push(splashWindow.loadFile(path.join(__dirname, 'renderer', 'splash.html')));
  }
  await Promise.all(loadTasks);

  setTimeout(() => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isVisible()) {
      return;
    }
    windowLogger.warn('Showing the main window after fallback timeout.');
    closeSplash();
    mainWindow.show();
  }, 12000);
}

async function getAppInfo() {
  const appSettings = store.getAppSettings();
  const envApiKey = process.env.OPENAI_API_KEY || process.env.WEBEX_COWORK_OPENAI_API_KEY || '';
  const configuredDefaultProxyUrl =
    process.env.WEBEX_COWORK_PROXY_URL ||
    process.env.HTTPS_PROXY ||
    process.env.HTTP_PROXY ||
    process.env.https_proxy ||
    process.env.http_proxy ||
    '';
  const defaultProxyUrl = configuredDefaultProxyUrl || (await detectLocalProxyUrl());

  return {
    projectRoot,
    dataDir: configuredDataDir,
    logFilePath: logger.filePath,
    provider: process.env.WEBEX_COWORK_PROVIDER || 'openai',
    hasStoredApiKey: Boolean(appSettings.apiKey),
    hasApiKey: Boolean(appSettings.apiKey || envApiKey),
    defaultProxyUrl,
    model: appSettings.model || process.env.WEBEX_COWORK_MODEL || 'gpt-5.4',
    appSettings
  };
}

ipcMain.handle('threads:list', async () => store.listThreadSummaries());
ipcMain.handle('threads:get', async (_event, threadId) => store.getThread(threadId));
ipcMain.handle('threads:create', async () => {
  const thread = store.createThread();
  broadcast({ type: 'threads-changed' });
  broadcast({ type: 'thread-changed', threadId: thread.id });
  return thread;
});
ipcMain.handle('threads:rename', async (_event, payload) => {
  const { threadId, title } = payload;
  const thread = store.renameThread(threadId, title);
  broadcast({ type: 'threads-changed' });
  broadcast({ type: 'thread-changed', threadId });
  return thread;
});
ipcMain.handle('threads:updateSoul', async (_event, payload) => {
  const { threadId, soul } = payload;
  const thread = store.updateThreadSoul(threadId, soul);
  broadcast({ type: 'threads-changed' });
  broadcast({ type: 'thread-changed', threadId });
  return thread;
});
ipcMain.handle('threads:updateSteer', async (_event, payload) => {
  const { threadId, steer, messageId } = payload;
  const thread = store.updateThreadSteer(threadId, steer, messageId);
  broadcast({ type: 'threads-changed' });
  broadcast({ type: 'thread-changed', threadId });
  return thread;
});
ipcMain.handle('threads:updateSettings', async (_event, payload) => {
  const { threadId, settings } = payload;
  const thread = store.updateThreadSettings(threadId, settings);
  broadcast({ type: 'threads-changed' });
  broadcast({ type: 'thread-changed', threadId });
  return thread;
});
ipcMain.handle('app:getInfo', async () => getAppInfo());
ipcMain.handle('app:updateSettings', async (_event, payload) => {
  ipcLogger.info('Updating local app settings.', {
    hasApiKey: Boolean(payload?.settings?.apiKey),
    hasProxyUrl: Boolean(payload?.settings?.proxyUrl),
    model: payload?.settings?.model || ''
  });
  const settings = store.updateAppSettings(payload.settings || {});
  agentService.invalidateProvider();
  broadcast({ type: 'app-settings-changed' });
  return settings;
});
ipcMain.handle('app:signOut', async () => {
  ipcLogger.warn('Signing out and clearing local session state.');
  await agentService.cancelAllRuns('Signed out.');
  cancelPendingApproval();
  await browserSessions.closeAll();
  store.resetLocalState();
  agentService.invalidateProvider();
  broadcast({ type: 'app-signed-out' });
  return await getAppInfo();
});
ipcMain.handle('app:quit', async () => {
  ipcLogger.info('Quit requested from the renderer.');
  app.quit();
  return { ok: true };
});
ipcMain.handle('agent:sendMessage', async (_event, payload) => {
  ipcLogger.info('Send message requested.', {
    threadId: payload.threadId,
    preview: String(payload.text || '').slice(0, 140)
  });
  const result = await agentService.runTurn(payload.threadId, payload.text);
  broadcast({ type: 'threads-changed' });
  broadcast({ type: 'thread-changed', threadId: payload.threadId });
  return result;
});
ipcMain.handle('agent:cancelRun', async (_event, payload) => {
  ipcLogger.warn('Run cancellation requested.', {
    threadId: payload.threadId
  });
  return agentService.cancelRun(payload.threadId);
});
ipcMain.handle('approval:resolve', async (_event, decision) => {
  if (!approvalRequestState) {
    return { ok: false };
  }
  ipcLogger.info('Approval resolved.', decision);
  const { resolve } = approvalRequestState;
  approvalRequestState = null;
  resolve(decision);
  broadcast({ type: 'approval-cleared' });
  return { ok: true };
});
ipcMain.on('app:rendererLog', (_event, payload) => {
  logger.logRendererMessage(payload);
});

app.on('second-instance', () => {
  mainLogger.info('Focusing the existing application instance.');
  const windowToFocus =
    (mainWindow && !mainWindow.isDestroyed() && mainWindow) ||
    (splashWindow && !splashWindow.isDestroyed() && splashWindow) ||
    null;

  if (!windowToFocus) {
    return;
  }

  if (windowToFocus.isMinimized()) {
    windowToFocus.restore();
  }

  windowToFocus.show();
  windowToFocus.focus();
});

app.whenReady().then(async () => {
  mainLogger.info('Electron app is ready.');
  if (!hasSingleInstanceLock) {
    return;
  }
  await createMainWindow();
});

app.on('window-all-closed', () => {
  mainLogger.info('All windows closed.', {
    platform: process.platform
  });
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', async () => {
  mainLogger.info('App activate event received.');
  if (hasSingleInstanceLock && BrowserWindow.getAllWindows().length === 0) {
    await createMainWindow();
  }
});

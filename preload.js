const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('webexCowork', {
  listThreads: () => ipcRenderer.invoke('threads:list'),
  getThread: (threadId) => ipcRenderer.invoke('threads:get', threadId),
  createThread: () => ipcRenderer.invoke('threads:create'),
  renameThread: (threadId, title) => ipcRenderer.invoke('threads:rename', { threadId, title }),
  updateSoul: (threadId, soul) => ipcRenderer.invoke('threads:updateSoul', { threadId, soul }),
  updateSteer: (threadId, steer, messageId = null) => ipcRenderer.invoke('threads:updateSteer', { threadId, steer, messageId }),
  updateSettings: (threadId, settings) => ipcRenderer.invoke('threads:updateSettings', { threadId, settings }),
  sendMessage: (threadId, text) => ipcRenderer.invoke('agent:sendMessage', { threadId, text }),
  cancelRun: (threadId) => ipcRenderer.invoke('agent:cancelRun', { threadId }),
  getAppInfo: () => ipcRenderer.invoke('app:getInfo'),
  updateAppSettings: (settings) => ipcRenderer.invoke('app:updateSettings', { settings }),
  signOut: () => ipcRenderer.invoke('app:signOut'),
  quitApp: () => ipcRenderer.invoke('app:quit'),
  resolveApproval: (decision) => ipcRenderer.invoke('approval:resolve', decision),
  onEvent: (callback) => {
    const wrapped = (_event, payload) => callback(payload);
    ipcRenderer.on('app:event', wrapped);
    return () => ipcRenderer.removeListener('app:event', wrapped);
  }
});

function emitRendererLog(level, message, meta = null) {
  ipcRenderer.send('app:rendererLog', {
    level,
    message: String(message || ''),
    meta
  });
}

window.addEventListener('error', (event) => {
  emitRendererLog('ERROR', event.message || 'Renderer error', {
    filename: event.filename || '',
    lineno: event.lineno || 0,
    colno: event.colno || 0,
    stack: event.error?.stack || ''
  });
});

window.addEventListener('unhandledrejection', (event) => {
  emitRendererLog('ERROR', 'Unhandled renderer promise rejection', {
    reason: event.reason?.stack || event.reason?.message || String(event.reason || '')
  });
});

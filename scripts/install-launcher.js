const fs = require('fs');
const path = require('path');

function installLauncher(options) {
  const appOutDir = path.resolve(options.appOutDir);
  const launcherPath = path.resolve(options.launcherPath);
  const entryExeName = options.entryExeName || 'Webex Cowork.exe';
  const coreExeName = options.coreExeName || 'Webex Cowork Core.exe';

  const entryPath = path.join(appOutDir, entryExeName);
  const corePath = path.join(appOutDir, coreExeName);

  if (!fs.existsSync(entryPath)) {
    throw new Error(`Main executable was not found at ${entryPath}`);
  }

  if (!fs.existsSync(launcherPath)) {
    throw new Error(`Launcher executable was not found at ${launcherPath}`);
  }

  if (fs.existsSync(corePath)) {
    fs.rmSync(corePath, { force: true });
  }

  fs.renameSync(entryPath, corePath);
  fs.copyFileSync(launcherPath, entryPath);

  return {
    entryPath,
    corePath
  };
}

module.exports = {
  installLauncher
};

const path = require('path');
const { buildLauncher } = require('./build-launcher');
const { installLauncher } = require('./install-launcher');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') {
    return;
  }

  const productFilename = context.packager.appInfo.productFilename;
  const launcherPath = buildLauncher({
    outputPath: path.join(
      context.packager.projectDir,
      'build',
      'launcher',
      `${productFilename} Launcher.exe`
    )
  });

  installLauncher({
    appOutDir: context.appOutDir,
    launcherPath,
    entryExeName: `${productFilename}.exe`,
    coreExeName: `${productFilename} Core.exe`
  });
};

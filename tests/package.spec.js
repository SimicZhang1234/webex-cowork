const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, expect } = require('@playwright/test');

const projectRoot = path.resolve(__dirname, '..');
const packageJsonPath = path.join(projectRoot, 'package.json');
const workflowPath = path.join(projectRoot, '.github', 'workflows', 'build-release.yml');
const mainProcessPath = path.join(projectRoot, 'main.js');
const claudePath = path.join(projectRoot, 'CLAUDE.md');

test('distribution scripts are present for start and packaging flows', async () => {
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));

  expect(packageJson.scripts['generate:icon']).toBeTruthy();
  expect(packageJson.scripts['build:launcher']).toContain('build-launcher.js');
  expect(packageJson.scripts['dist:win']).toContain('msi');
  expect(packageJson.scripts['dist:win']).toContain('portable');
  expect(packageJson.scripts['dist:win:exe']).toContain('portable');
  expect(packageJson.scripts['dist:mac']).toContain('dmg');
  expect(packageJson.scripts.start).toBe('electron .');
});

test('electron-builder config targets windows msi and mac dmg', async () => {
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));

  expect(packageJson.build.win.target).toContain('msi');
  expect(packageJson.build.win.target).toContain('portable');
  expect(packageJson.build.mac.target).toContain('dmg');
  expect(packageJson.build.win.icon).toBe('build/icon.png');
  expect(packageJson.build.mac.icon).toBe('build/icon.png');
  expect(packageJson.build.afterPack).toBe('./scripts/after-pack.js');
  expect(packageJson.build.productName).toBe('Webex Cowork');
  expect(packageJson.build.artifactName).toContain('Webex-Cowork');
});

test('launcher files and release workflow exist', async () => {
  const launcherFiles = [
    path.join(projectRoot, 'start-webex-cowork.ps1'),
    path.join(projectRoot, 'run-webex-cowork.cmd'),
    path.join(projectRoot, 'build-webex-cowork.ps1'),
    path.join(projectRoot, 'build-webex-cowork.cmd'),
    path.join(projectRoot, 'scripts', 'generate-icon.js'),
    path.join(projectRoot, 'scripts', 'build-launcher.js'),
    path.join(projectRoot, 'scripts', 'install-launcher.js'),
    path.join(projectRoot, 'scripts', 'after-pack.js'),
    path.join(projectRoot, 'launcher', 'WebexCoworkLauncher.cs')
  ];

  for (const filePath of launcherFiles) {
    expect(fs.existsSync(filePath), `${filePath} should exist`).toBeTruthy();
  }

  const workflow = fs.readFileSync(workflowPath, 'utf8');
  expect(workflow).toContain('windows-latest');
  expect(workflow).toContain('macos-latest');
  expect(workflow).toContain('npm run dist:win');
  expect(workflow).toContain('npm run dist:mac');
});

test('launcher helpers compile and swap the packaged entry executable on Windows', async () => {
  test.skip(process.platform !== 'win32', 'Launcher compilation is Windows-only.');

  const { buildLauncher } = require(path.join(projectRoot, 'scripts', 'build-launcher.js'));
  const { installLauncher } = require(path.join(projectRoot, 'scripts', 'install-launcher.js'));
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-launcher-'));
  const launcherOutput = path.join(tempDir, 'LauncherUnderTest.exe');
  const appOutDir = path.join(tempDir, 'app');
  const entryExePath = path.join(appOutDir, 'Webex Cowork.exe');

  try {
    fs.mkdirSync(appOutDir, { recursive: true });
    fs.writeFileSync(entryExePath, 'core-binary-placeholder', 'utf8');

    const builtLauncherPath = buildLauncher({ outputPath: launcherOutput });
    expect(fs.existsSync(builtLauncherPath)).toBeTruthy();

    const result = installLauncher({
      appOutDir,
      launcherPath: builtLauncherPath
    });

    expect(fs.existsSync(result.entryPath)).toBeTruthy();
    expect(fs.existsSync(result.corePath)).toBeTruthy();
    expect(fs.readFileSync(result.corePath, 'utf8')).toBe('core-binary-placeholder');
    expect(fs.statSync(result.entryPath).size).toBeGreaterThan(0);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('packaged builds use the system userData directory by default', async () => {
  const mainProcessSource = fs.readFileSync(mainProcessPath, 'utf8');
  expect(mainProcessSource).toContain("app.isPackaged ? app.getPath('userData')");
});

test('packaged Windows builds rely on the launcher splash instead of opening a second Electron splash window', async () => {
  const mainProcessSource = fs.readFileSync(mainProcessPath, 'utf8');
  expect(mainProcessSource).toContain("const shouldUseEmbeddedSplash = !app.isPackaged || process.platform !== 'win32';");
  expect(mainProcessSource).toContain("const shouldShowMainWindowImmediately = app.isPackaged && process.platform === 'win32';");
});

test('CLAUDE.md documents the project structure and log conventions for future agents', async () => {
  expect(fs.existsSync(claudePath)).toBeTruthy();
  const claudeDoc = fs.readFileSync(claudePath, 'utf8');

  expect(claudeDoc).toContain('# Webex Cowork Agent Notes');
  expect(claudeDoc).toContain('cowork.log');
  expect(claudeDoc).toContain('[MAIN]');
  expect(claudeDoc).toContain('[AGENT]');
  expect(claudeDoc).toContain('src/tool-runner.js');
  expect(claudeDoc).toContain('tests/e2e.spec.js');
});

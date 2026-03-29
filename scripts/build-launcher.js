const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const projectRoot = path.resolve(__dirname, '..');
const defaultSourcePath = path.join(projectRoot, 'launcher', 'WebexCoworkLauncher.cs');
const defaultOutputPath = path.join(projectRoot, 'build', 'launcher', 'Webex Cowork Launcher.exe');

function findCscCompiler() {
  const candidates = [
    process.env.WEBEX_COWORK_CSC_PATH,
    'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
    'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe'
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    'Unable to find csc.exe. Set WEBEX_COWORK_CSC_PATH or install the .NET Framework compiler tools.'
  );
}

function buildLauncher(options = {}) {
  if (process.platform !== 'win32') {
    return null;
  }

  const sourcePath = path.resolve(options.sourcePath || defaultSourcePath);
  const outputPath = path.resolve(options.outputPath || defaultOutputPath);
  const outputDir = path.dirname(outputPath);
  fs.mkdirSync(outputDir, { recursive: true });

  const compilerPath = options.compilerPath || findCscCompiler();
  const args = [
    '/nologo',
    '/target:winexe',
    '/optimize+',
    '/platform:anycpu',
    '/reference:System.dll',
    '/reference:System.Drawing.dll',
    '/reference:System.Windows.Forms.dll',
    `/out:${outputPath}`,
    sourcePath
  ];

  const result = spawnSync(compilerPath, args, {
    cwd: projectRoot,
    encoding: 'utf8'
  });

  if (result.status !== 0) {
    throw new Error(
      `Launcher build failed.\nstdout:\n${result.stdout || '(empty)'}\nstderr:\n${result.stderr || '(empty)'}`
    );
  }

  return outputPath;
}

if (require.main === module) {
  const outputPath = buildLauncher();
  if (outputPath) {
    process.stdout.write(`${outputPath}\n`);
  }
}

module.exports = {
  buildLauncher,
  findCscCompiler,
  defaultOutputPath
};

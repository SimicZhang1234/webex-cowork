const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { test, expect } = require('@playwright/test');
const { browserSessions } = require('../src/browser-session');
const { runToolCall } = require('../src/tool-runner');

let fixtureRoot;

function createThread(rootPath = fixtureRoot) {
  return {
    id: crypto.randomUUID(),
    soul: {
      name: 'Toolchain',
      instructions: '',
      allowedRoots: [rootPath],
      blockedCommands: []
    },
    steer: '',
    settings: {
      reasoningEffort: 'medium',
      commandTimeoutMs: 600000
    },
    autoApproveRules: []
  };
}

function createContext(rootPath = fixtureRoot) {
  const threadRules = [];
  const globalRules = [];
  return {
    projectRoot: rootPath,
    dataDir: path.join(rootPath, '.test-data'),
    store: {
      dataDir: path.join(rootPath, '.test-data'),
      getGlobalRules: () => globalRules,
      addGlobalRule: (rule) => globalRules.push(rule),
      addThreadAutoApproveRule: (_threadId, rule) => threadRules.push(rule)
    },
    requestApproval: async () => ({ approved: true, scope: 'once' }),
    isCancelled: () => false,
    registerCancelable: () => () => {},
    setRuntime: () => {}
  };
}

async function run(call, rootPath = fixtureRoot) {
  const thread = createThread(rootPath);
  const context = createContext(rootPath);
  return runToolCall(call, thread, context);
}

test.beforeAll(() => {
  process.env.WEBEX_COWORK_BROWSER_HEADLESS = '1';
  fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-toolchain-'));
  fs.mkdirSync(path.join(fixtureRoot, '.test-data'), { recursive: true });
  fs.writeFileSync(path.join(fixtureRoot, 'app.log'), 'panic: renderer crashed\nrecovered: false\n', 'utf8');
  fs.writeFileSync(path.join(fixtureRoot, 'index.js'), 'console.log("alpha");\nconsole.log("beta");\n', 'utf8');
});

test.afterAll(async () => {
  await browserSessions.closeAll();
  fs.rmSync(fixtureRoot, { recursive: true, force: true });
});

test('list_files returns local files for coding workflows', async () => {
  const result = await run({
    name: 'list_files',
    arguments: {
      root: fixtureRoot,
      max_entries: 20
    }
  });

  expect(result.ok).toBeTruthy();
  expect(result.files.some((filePath) => filePath.endsWith('index.js'))).toBeTruthy();
  expect(result.files.some((filePath) => filePath.endsWith('app.log'))).toBeTruthy();
});

test('search_files finds crash text in logs', async () => {
  const result = await run({
    name: 'search_files',
    arguments: {
      root: fixtureRoot,
      pattern: 'renderer crashed',
      max_matches: 10
    }
  });

  expect(result.ok).toBeTruthy();
  expect(result.matches).toHaveLength(1);
  expect(result.matches[0].path).toContain('app.log');
});

test('write_file creates new source files', async () => {
  const targetPath = path.join(fixtureRoot, 'src', 'generated.js');
  const result = await run({
    name: 'write_file',
    arguments: {
      path: targetPath,
      content: 'export const generated = true;\n'
    }
  });

  expect(result.ok).toBeTruthy();
  expect(fs.readFileSync(targetPath, 'utf8')).toContain('generated = true');
});

test('apply_patch updates existing files without shelling out', async () => {
  const filePath = path.join(fixtureRoot, 'index.js');
  const result = await run({
    name: 'apply_patch',
    arguments: {
      path: filePath,
      replacements: [
        {
          search: 'console.log("beta");',
          replace: 'console.log("beta-fixed");'
        }
      ]
    }
  });

  expect(result.ok).toBeTruthy();
  expect(fs.readFileSync(filePath, 'utf8')).toContain('beta-fixed');
});

test('browser_snapshot can inspect a dashboard-like page', async () => {
  const thread = createThread(fixtureRoot);
  const context = createContext(fixtureRoot);
  const url = pathToFileURL(path.join(__dirname, 'fixtures', 'mock-grafana.html')).href;

  const openResult = await runToolCall(
    {
      name: 'browser_open',
      arguments: { url }
    },
    thread,
    context
  );
  expect(openResult.ok).toBeTruthy();

  const snapshotResult = await runToolCall(
    {
      name: 'browser_snapshot',
      arguments: {}
    },
    thread,
    context
  );

  expect(snapshotResult.ok).toBeTruthy();
  expect(snapshotResult.title).toContain('Mock Grafana Dashboard');
  expect(snapshotResult.bodyText).toContain('Latency p95');
  expect(snapshotResult.interactiveElements.some((item) => item.selector === '#edit-chart')).toBeTruthy();

  await runToolCall({ name: 'browser_close', arguments: {} }, thread, context);
});

test('browser toolchain can update a grafana-style chart', async () => {
  const thread = createThread(fixtureRoot);
  const context = createContext(fixtureRoot);
  const url = pathToFileURL(path.join(__dirname, 'fixtures', 'mock-grafana.html')).href;

  await runToolCall({ name: 'browser_open', arguments: { url } }, thread, context);
  await runToolCall({ name: 'browser_click', arguments: { selector: '#edit-chart' } }, thread, context);
  await runToolCall(
    { name: 'browser_type', arguments: { selector: '#title-input', text: 'Latency heatmap' } },
    thread,
    context
  );
  await runToolCall(
    {
      name: 'browser_eval',
      arguments: {
        expression: 'document.querySelector("#color-select").value = "orange"; ({ color: document.querySelector("#color-select").value })'
      }
    },
    thread,
    context
  );
  await runToolCall({ name: 'browser_click', arguments: { selector: '#save-chart' } }, thread, context);
  await runToolCall({ name: 'browser_wait_for', arguments: { text: 'Latency heatmap' } }, thread, context);

  const stateResult = await runToolCall(
    {
      name: 'browser_eval',
      arguments: {
        expression: 'window.dashboardState'
      }
    },
    thread,
    context
  );

  expect(stateResult.ok).toBeTruthy();
  expect(stateResult.value.title).toBe('Latency heatmap');
  expect(stateResult.value.color).toBe('orange');

  await runToolCall({ name: 'browser_close', arguments: {} }, thread, context);
});

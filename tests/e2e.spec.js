const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { test, expect, _electron: electron } = require('@playwright/test');

function isoOffset(offsetMs) {
  return new Date(Date.now() + offsetMs).toISOString();
}

function createThreadRecord(title, rootPath, offsetMs) {
  return {
    id: crypto.randomUUID(),
    title,
    createdAt: isoOffset(offsetMs),
    updatedAt: isoOffset(offsetMs),
    status: 'idle',
    lastError: '',
    lastResponseId: null,
    soul: {
      name: 'Safe Analyst',
      instructions: 'Prefer read_file for inspection, keep answers concise, and explain briefly before major actions.',
      allowedRoots: [rootPath],
      blockedCommands: ['rm ', 'del ', 'rmdir', 'Remove-Item', 'Move-Item', 'git push']
    },
    steer: '',
    steerMessageId: null,
    settings: {
      reasoningEffort: 'medium',
      commandTimeoutMs: 45000
    },
    runtime: {
      phase: 'idle',
      summary: '',
      modelStep: '',
      toolName: '',
      commandLine: '',
      canCancel: false,
      approvalRequest: null
    },
    messages: [],
    activity: [],
    autoApproveRules: []
  };
}

function seedThreads(dataDir, count, rootPath) {
  const threadsDir = path.join(dataDir, 'threads');
  fs.mkdirSync(threadsDir, { recursive: true });
  for (let index = 0; index < count; index += 1) {
    const title = `Thread ${String(index + 1).padStart(4, '0')}`;
    const record = createThreadRecord(title, rootPath, -index * 1000);
    fs.writeFileSync(path.join(threadsDir, `${record.id}.json`), JSON.stringify(record, null, 2), 'utf8');
  }
}

async function launchApp(dataDir, extraEnv = {}) {
  const electronPath = require('electron');
  const app = await electron.launch({
    executablePath: electronPath,
    args: [path.join(__dirname, '..')],
    env: {
      ...process.env,
      WEBEX_COWORK_PROVIDER: 'fake',
      WEBEX_COWORK_DATA_DIR: dataDir,
      ...extraEnv
    }
  });

  let page = null;
  const deadline = Date.now() + 20000;

  while (Date.now() < deadline) {
    for (const candidate of app.windows()) {
      if (candidate.isClosed()) {
        continue;
      }
      try {
        const threadList = candidate.locator('[data-testid="thread-list"]');
        if ((await threadList.count()) > 0) {
          await candidate.waitForSelector('[data-testid="thread-list"]');
          page = candidate;
          break;
        }
      } catch (_error) {
        // Window can disappear while Electron is still swapping splash and main windows.
      }
    }

    if (page) {
      break;
    }

    try {
      await app.waitForEvent('window', { timeout: 500 });
    } catch (_error) {
      // Keep polling until the main window is ready.
    }
  }

  if (!page) {
    throw new Error('The main Webex Cowork window did not appear before the test timeout.');
  }

  return { app, page };
}

async function closeAndCleanup(app, dataDir) {
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}

async function sendComposerMessage(page, text) {
  await page.locator('[data-testid="composer-input"]').fill(text);
  await page.locator('[data-testid="send-button"]').click();
}

async function waitForAssistantReply(page, expectedText) {
  await expect(page.locator('.message.assistant').last()).toContainText(expectedText);
  await expect(page.locator('[data-testid="send-button"]')).toHaveText('Send');
}

async function sendAndWaitForReply(page, text, expectedText) {
  await sendComposerMessage(page, text);
  await waitForAssistantReply(page, expectedText);
}

async function messageScrollGap(page) {
  return page.locator('[data-testid="messages"]').evaluate((element) =>
    Math.max(0, element.scrollHeight - element.clientHeight - element.scrollTop)
  );
}

test('first-time token UI persists local connection settings', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const firstLaunch = await launchApp(dataDir, {
    WEBEX_COWORK_PROVIDER: 'openai',
    OPENAI_API_KEY: '',
    WEBEX_COWORK_OPENAI_API_KEY: ''
  });

  await expect(firstLaunch.page.locator('[data-testid="setup-overlay"]')).toBeVisible();
  await firstLaunch.page.locator('[data-testid="setup-api-key"]').fill('sk-test-ui-token');
  await firstLaunch.page.locator('[data-testid="setup-proxy-url"]').fill('http://127.0.0.1:7890');
  await firstLaunch.page.locator('[data-testid="setup-model"]').fill('gpt-5.4');
  await firstLaunch.page.locator('[data-testid="setup-continue-button"]').click();
  await expect(firstLaunch.page.locator('[data-testid="setup-overlay"]')).toBeHidden();
  await firstLaunch.page.locator('[data-testid="header-menu-button"]').click();
  await firstLaunch.page.locator('[data-testid="open-settings-modal-button"]').click();
  await expect(firstLaunch.page.locator('#session-api-key')).toContainText('saved locally');
  await firstLaunch.page.locator('[data-testid="close-settings-modal-button"]').click();

  await firstLaunch.app.close();

  const relaunched = await launchApp(dataDir, {
    WEBEX_COWORK_PROVIDER: 'openai',
    OPENAI_API_KEY: '',
    WEBEX_COWORK_OPENAI_API_KEY: ''
  });
  await expect(relaunched.page.locator('[data-testid="setup-overlay"]')).toBeHidden();
  await relaunched.page.locator('[data-testid="header-menu-button"]').click();
  await relaunched.page.locator('[data-testid="open-settings-modal-button"]').click();
  await expect(relaunched.page.locator('[data-testid="app-api-key"]')).toHaveValue('sk-test-ui-token');
  await expect(relaunched.page.locator('[data-testid="app-proxy-url"]')).toHaveValue('http://127.0.0.1:7890');
  await expect(relaunched.page.locator('[data-testid="app-model"]')).toHaveValue('gpt-5.4');
  await relaunched.page.locator('[data-testid="close-settings-modal-button"]').click();
  await relaunched.app.close();

  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('sign out clears saved local data and returns to setup', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir, {
    WEBEX_COWORK_PROVIDER: 'openai',
    OPENAI_API_KEY: '',
    WEBEX_COWORK_OPENAI_API_KEY: ''
  });

  await expect(page.locator('[data-testid="setup-overlay"]')).toBeVisible();
  await page.locator('[data-testid="setup-api-key"]').fill('sk-signout-test');
  await page.locator('[data-testid="setup-continue-button"]').click();
  await expect(page.locator('[data-testid="setup-overlay"]')).toBeHidden();

  await page.locator('[data-testid="header-menu-button"]').click();
  await page.locator('[data-testid="sign-out-button"]').click();

  await expect(page.locator('[data-testid="setup-overlay"]')).toBeVisible();
  await expect(page.locator('[data-testid="setup-api-key"]')).toHaveValue('');
  await expect(page.locator('[data-testid="thread-item"]')).toHaveCount(0);

  await closeAndCleanup(app, dataDir);
});

test('setup overlay still appears when only an environment api key exists', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir, {
    WEBEX_COWORK_PROVIDER: 'openai',
    OPENAI_API_KEY: 'sk-env-only',
    WEBEX_COWORK_OPENAI_API_KEY: ''
  });

  await expect(page.locator('[data-testid="setup-overlay"]')).toBeVisible();
  await page.locator('[data-testid="setup-api-key"]').fill('sk-saved-local-key');
  await page.locator('[data-testid="setup-continue-button"]').click();
  await expect(page.locator('[data-testid="setup-overlay"]')).toBeHidden();

  await closeAndCleanup(app, dataDir);
});

test('shows a branded loading overlay before the shell is ready', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);

  await expect(page.locator('body')).toHaveAttribute('data-app-ready', 'true');
  await expect(page.locator('[data-testid="app-loading-overlay"]')).toBeHidden();
  await expect(page.locator('#app-loading-status')).toContainText(/Loading|Opening|Starting|Preparing/i);

  await closeAndCleanup(app, dataDir);
});

test('sidebar stays minimal and the composer hint text stays hidden', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);

  await expect(page.locator('.sidebar-name')).toHaveCount(0);
  await expect(page.locator('[data-testid="composer-input"]')).toHaveAttribute('placeholder', 'Ask');
  await expect(page.locator('.composer-hint')).toHaveCount(0);

  await closeAndCleanup(app, dataDir);
});

test('writes a cowork.log file inside the local data directory', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);
  const logPath = path.join(dataDir, 'cowork.log');

  await expect.poll(() => fs.existsSync(logPath)).toBeTruthy();
  await expect
    .poll(() => fs.readFileSync(logPath, 'utf8'))
    .toContain('[MAIN] Webex Cowork booting.');

  await sendComposerMessage(page, 'Please [test] exec hello');
  await page.locator('[data-testid="inline-runtime"]').getByTestId('runtime-approve-once-button').click();
  await waitForAssistantReply(page, 'hello from Webex Cowork');
  await expect
    .poll(() => fs.readFileSync(logPath, 'utf8'))
    .toContain('[TOOL] Command finished.');

  await closeAndCleanup(app, dataDir);
});

test('launches, renames a thread, and persists soul plus run settings', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);

  await expect(page.locator('[data-testid="thread-list"]')).toBeVisible();
  await expect(page.locator('[data-testid="composer-controls"]')).toBeVisible();
  await page.locator('[data-testid="composer-input"]').fill('This first message should auto-name the thread');
  await page.locator('[data-testid="send-button"]').click();
  await expect(page.locator('#thread-title')).toContainText('This first message should auto-name');

  await page.locator('[data-testid="rename-thread-button"]').click();
  await page.locator('[data-testid="rename-thread-input"]').fill('Renamed Thread');
  await page.locator('[data-testid="rename-thread-save-button"]').click();
  await expect(page.locator('#thread-title')).toHaveText('Renamed Thread');

  await page.locator('[data-testid="header-menu-button"]').click();
  await page.locator('[data-testid="open-settings-modal-button"]').click();
  await expect(page.locator('[data-testid="settings-modal-backdrop"]')).toBeVisible();
  await page.locator('[data-testid="soul-name"]').fill('Ops Guard');
  await page.locator('[data-testid="soul-instructions"]').fill('Stay inside the project root and explain tool usage.');
  await page.locator('[data-testid="save-settings-button"]').click();
  await expect(page.locator('[data-testid="settings-modal-backdrop"]')).toBeHidden();

  await page.locator('[data-testid="effort-option-high"]').click();
  await page.locator('[data-testid="timeout-option-long"]').click();

  await app.close();

  const relaunched = await launchApp(dataDir);
  await expect(relaunched.page.locator('#thread-title')).toHaveText('Renamed Thread');
  await expect(relaunched.page.locator('[data-testid="effort-option-high"]')).toHaveClass(/active/);
  await expect(relaunched.page.locator('[data-testid="timeout-option-long"]')).toHaveClass(/active/);
  await relaunched.page.locator('[data-testid="header-menu-button"]').click();
  await relaunched.page.locator('[data-testid="open-settings-modal-button"]').click();
  await expect(relaunched.page.locator('[data-testid="soul-name"]')).toHaveValue('Ops Guard');
  await relaunched.app.close();

  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('composer auto-resizes for long drafts and resets after sending', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);

  const composer = page.locator('[data-testid="composer-input"]');
  const initialHeight = await composer.evaluate((element) => element.clientHeight);
  await composer.fill(Array.from({ length: 18 }, (_, index) => `line ${index + 1}`).join('\n'));
  const expandedHeight = await composer.evaluate((element) => element.clientHeight);

  expect(expandedHeight).toBeGreaterThan(initialHeight);
  expect(expandedHeight).toBeLessThanOrEqual(168);

  await page.locator('[data-testid="send-button"]').click();
  const resetHeight = await composer.evaluate((element) => element.clientHeight);
  expect(resetHeight).toBeLessThanOrEqual(initialHeight + 10);

  await closeAndCleanup(app, dataDir);
});

test('composer sends on Enter and keeps newline on Shift+Enter', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);

  const composer = page.locator('[data-testid="composer-input"]');
  await composer.click();
  await composer.type('first line');
  await page.keyboard.press('Shift+Enter');
  await composer.type('second line');
  await expect(composer).toHaveValue('first line\nsecond line');
  await page.keyboard.press('Enter');

  await expect(page.locator('.message.user').last()).toContainText('first line');
  await expect(page.locator('.message.user').last()).toContainText('second line');
  await expect(page.locator('.message.assistant').last()).toContainText('first line');
  await expect(page.locator('.message.assistant').last()).toContainText('second line');

  await closeAndCleanup(app, dataDir);
});

test('renders markdown in assistant messages', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);

  await page.locator('[data-testid="composer-input"]').fill('Please [test] markdown');
  await page.locator('[data-testid="send-button"]').click();

  const assistantMessage = page.locator('.message.assistant').last();
  await expect(assistantMessage.locator('h1')).toHaveText('Markdown Title');
  await expect(assistantMessage.locator('li')).toHaveCount(2);
  await expect(assistantMessage.locator('pre code')).toContainText('console.log("hello");');
  await expect(assistantMessage.locator('table')).toBeVisible();

  await closeAndCleanup(app, dataDir);
});

test('sending while a run is active turns the next message into steer', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);

  await page.locator('[data-testid="composer-input"]').fill('Please [test] running steer base');
  await page.locator('[data-testid="send-button"]').click();
  await expect(page.locator('[data-testid="send-button"]')).toHaveText('Steer');
  await page.locator('[data-testid="composer-input"]').fill('Please focus on logs only.');
  await page.locator('[data-testid="send-button"]').click();

  await expect(page.locator('.message.steer-message').last()).toContainText('Please focus on logs only.');
  await expect(page.locator('.message.assistant').last()).toContainText('Applied steer while running: Please focus on logs only.');
  await expect(page.locator('[data-testid="send-button"]')).toHaveText('Send');

  await closeAndCleanup(app, dataDir);
});

test('runtime progress shows live status styling while the run is active', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);

  await page.locator('[data-testid="composer-input"]').fill('Please [test] running steer base');
  await page.locator('[data-testid="send-button"]').click();

  const inlineRuntime = page.locator('[data-testid="inline-runtime"]');
  await expect(inlineRuntime).toBeVisible();
  await expect(inlineRuntime.locator('.inline-runtime-live.busy')).toBeVisible();
  await expect(page.locator('[data-testid="thread-state-pill"]')).toHaveClass(/busy/);
  await expect(page.locator('[data-testid="composer-mode-line"]')).toBeEmpty();

  await closeAndCleanup(app, dataDir);
});

test('shows inline approval controls and auto-allows next matching command', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);

  await page.locator('[data-testid="composer-input"]').fill('Please [test] exec hello');
  await page.locator('[data-testid="send-button"]').click();

  const inlineRuntime = page.locator('[data-testid="inline-runtime"]');
  await expect(inlineRuntime).toBeVisible();
  await expect(page.locator('[data-testid="thread-state-pill"]')).toContainText(/running|awaiting approval|thinking|executing/i);
  await expect(inlineRuntime).toContainText('I will run a short local command now.');
  await expect(inlineRuntime).toContainText('awaiting approval');
  await expect(inlineRuntime.locator('[data-testid="inline-runtime-detail-card"]')).toContainText('exec_command');
  await expect(inlineRuntime.locator('[data-testid="inline-runtime-substeps"]')).toContainText('exec_command requested');
  await expect(inlineRuntime.getByTestId('runtime-approve-thread-button')).toBeVisible();
  await inlineRuntime.getByTestId('runtime-approve-thread-button').click();
  await expect(page.locator('.message.assistant').last()).toContainText('hello from Webex Cowork');

  await page.locator('[data-testid="composer-input"]').fill('Please [test] exec hello');
  await page.locator('[data-testid="send-button"]').click();
  await expect(page.locator('.message.assistant').last()).toContainText('hello from Webex Cowork');
  await expect(page.getByTestId('runtime-approve-thread-button')).toHaveCount(0);

  await closeAndCleanup(app, dataDir);
});

test('runtime card streams temporary command output before the final reply', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);

  await page.locator('[data-testid="composer-input"]').fill('Please [test] exec progress');
  await page.locator('[data-testid="send-button"]').click();

  const inlineRuntime = page.locator('[data-testid="inline-runtime"]');
  await expect(inlineRuntime.getByTestId('runtime-approve-once-button')).toBeVisible();
  await inlineRuntime.getByTestId('runtime-approve-once-button').click();

  await expect(inlineRuntime.locator('[data-testid="inline-runtime-detail-card"]')).toContainText('stdout: step 1');
  await expect(inlineRuntime.locator('[data-testid="inline-runtime-substeps"]')).toContainText('stdout: step 1');
  await expect(page.locator('.message.assistant').last()).toContainText('step 3');

  await closeAndCleanup(app, dataDir);
});

test('settings popup opens from the menu and closes with escape', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);

  await page.locator('[data-testid="header-menu-button"]').click();
  await expect(page.locator('[data-testid="header-menu"] .header-menu-item')).toHaveCount(3);
  await expect(page.locator('[data-testid="open-settings-modal-button"]')).toHaveText('Settings');
  await expect(page.locator('[data-testid="sign-out-button"]')).toHaveText('Sign out');
  await expect(page.locator('[data-testid="quit-button"]')).toHaveText('Quit');
  await page.locator('[data-testid="open-settings-modal-button"]').click();
  await expect(page.locator('[data-testid="settings-modal-backdrop"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-testid="settings-modal-backdrop"]')).toBeHidden();

  await closeAndCleanup(app, dataDir);
});

test('quit closes the app from the header menu', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);

  const closed = page.waitForEvent('close');
  await page.locator('[data-testid="header-menu-button"]').click();
  await page.locator('[data-testid="quit-button"]').click();
  await closed;
  await app.close().catch(() => {});

  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('esc cancels a long-running command after approval', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);

  await page.locator('[data-testid="composer-input"]').fill('Please [test] exec slow');
  await page.locator('[data-testid="send-button"]').click();

  const inlineRuntime = page.locator('[data-testid="inline-runtime"]');
  await expect(inlineRuntime.getByTestId('runtime-approve-once-button')).toBeVisible();
  await inlineRuntime.getByTestId('runtime-approve-once-button').click();
  await expect(inlineRuntime.getByTestId('runtime-cancel-button')).toBeVisible();
  await page.keyboard.press('Escape');

  await expect(page.locator('.message.assistant').last()).toContainText('Execution cancelled.');

  await closeAndCleanup(app, dataDir);
});

test('can open a local folder through exec_command launch handling', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);

  await page.locator('[data-testid="composer-input"]').fill('Please [test] open folder');
  await page.locator('[data-testid="send-button"]').click();

  const inlineRuntime = page.locator('[data-testid="inline-runtime"]');
  await expect(inlineRuntime.getByTestId('runtime-approve-once-button')).toBeVisible();
  await inlineRuntime.getByTestId('runtime-approve-once-button').click();

  await expect(page.locator('.message.assistant').last()).toContainText('opened with: explorer.exe');

  await closeAndCleanup(app, dataDir);
});

test('handles provider and network-style errors gracefully in the UI', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir, {
    WEBEX_COWORK_PROVIDER: 'broken'
  });

  await page.locator('[data-testid="composer-input"]').fill('Hello broken provider');
  await page.locator('[data-testid="send-button"]').click();

  await expect(page.locator('.message.assistant').last()).toContainText('network or proxy is unavailable');
  await expect(page.locator('[data-testid="thread-state-summary"]')).toContainText('network or proxy is unavailable');
  await expect(page.locator('[data-testid="thread-state-pill"]')).toContainText('error');

  await closeAndCleanup(app, dataDir);
});

test('runtime ticker and temporary results keep updating while work is in progress', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);

  await sendComposerMessage(page, 'Please [test] running steer base');
  const liveTicker = page.locator('[data-testid="inline-runtime-live"]');
  await expect(liveTicker).toBeVisible();
  const firstTicker = await liveTicker.textContent();
  await page.waitForTimeout(360);
  const secondTicker = await liveTicker.textContent();
  expect(secondTicker).not.toBe(firstTicker);

  await sendComposerMessage(page, 'Please focus on the latest logs only.');
  await waitForAssistantReply(page, 'Applied steer while running: Please focus on the latest logs only.');

  await sendComposerMessage(page, 'Please [test] exec progress');
  const inlineRuntime = page.locator('[data-testid="inline-runtime"]');
  await expect(inlineRuntime.getByTestId('runtime-approve-once-button')).toBeVisible();
  await inlineRuntime.getByTestId('runtime-approve-once-button').click();

  const detailCard = inlineRuntime.locator('[data-testid="inline-runtime-detail-card"]');
  await expect.poll(async () => (await detailCard.textContent()) || '').toContain('stdout: step 1');
  await expect.poll(async () => (await detailCard.textContent()) || '').toContain('stdout: step 2');
  await waitForAssistantReply(page, 'step 3');

  await closeAndCleanup(app, dataDir);
});

test('handles large thread counts with virtualized rendering', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  seedThreads(dataDir, 1500, path.join(__dirname, '..'));
  const { app, page } = await launchApp(dataDir);

  const renderedCount = await page.locator('.thread-item').count();
  expect(renderedCount).toBeLessThan(80);

  await page.locator('[data-testid="thread-list"]').evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    element.dispatchEvent(new Event('scroll'));
  });

  await page.waitForTimeout(200);
  await expect(page.getByText('Thread 1500')).toBeVisible();
  await page.getByText('Thread 1500').click();
  await expect(page.locator('#thread-title')).toHaveText('Thread 1500');

  await closeAndCleanup(app, dataDir);
});

test('long mixed sessions stay responsive across many turns', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-'));
  const { app, page } = await launchApp(dataDir);

  await sendAndWaitForReply(
    page,
    'Long session kickoff: summarize what we are doing and keep it short.',
    'Fake provider reply: Long session kickoff: summarize what we are doing and keep it short.'
  );

  await page.locator('[data-testid="rename-thread-button"]').click();
  await page.locator('[data-testid="rename-thread-input"]').fill('Long Session Thread');
  await page.locator('[data-testid="rename-thread-save-button"]').click();
  await expect(page.locator('#thread-title')).toHaveText('Long Session Thread');

  await page.locator('[data-testid="header-menu-button"]').click();
  await page.locator('[data-testid="open-settings-modal-button"]').click();
  await page.locator('[data-testid="soul-name"]').fill('Long Session Soul');
  await page.locator('[data-testid="soul-instructions"]').fill('Stay concise, keep the session steady, and prefer safe tools.');
  await page.locator('[data-testid="save-settings-button"]').click();
  await expect(page.locator('[data-testid="settings-modal-backdrop"]')).toBeHidden();

  for (let index = 1; index <= 14; index += 1) {
    const prompt = `Long session turn ${index}: review task ${index} and note the next safe step.`;
    await sendAndWaitForReply(page, prompt, `Fake provider reply: ${prompt}`);
  }

  await sendComposerMessage(page, 'Please [test] exec hello');
  let inlineRuntime = page.locator('[data-testid="inline-runtime"]');
  await expect(inlineRuntime.getByTestId('runtime-approve-once-button')).toBeVisible();
  await inlineRuntime.getByTestId('runtime-approve-once-button').click();
  await waitForAssistantReply(page, 'hello from Webex Cowork');

  await sendComposerMessage(page, 'Please [test] exec progress');
  inlineRuntime = page.locator('[data-testid="inline-runtime"]');
  await expect(inlineRuntime.getByTestId('runtime-approve-once-button')).toBeVisible();
  await inlineRuntime.getByTestId('runtime-approve-once-button').click();
  await expect
    .poll(async () => (await inlineRuntime.locator('[data-testid="inline-runtime-detail-card"]').textContent()) || '', {
      timeout: 9000
    })
    .toMatch(/stdout: step 1|stdout: step 2/i);
  await waitForAssistantReply(page, 'step 3');

  await sendComposerMessage(page, 'Please [test] running steer base');
  await expect(page.locator('[data-testid="send-button"]')).toHaveText('Steer');
  await sendComposerMessage(page, 'Please keep the answer focused on logs and blockers.');
  await waitForAssistantReply(page, 'Applied steer while running: Please keep the answer focused on logs and blockers.');

  for (let index = 15; index <= 24; index += 1) {
    const prompt = `Long session turn ${index}: continue the thread and keep the answer compact.`;
    await sendAndWaitForReply(page, prompt, `Fake provider reply: ${prompt}`);
  }

  await expect(page.locator('#thread-title')).toHaveText('Long Session Thread');
  await expect(page.locator('[data-testid="thread-state-pill"]')).toContainText('idle');
  await expect(page.locator('[data-testid="send-button"]')).toHaveText('Send');
  await expect(page.locator('[data-testid="inline-runtime"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="activity-list"] .activity-item').first()).toBeVisible();

  const totalMessages = await page.locator('[data-testid="message"]').count();
  expect(totalMessages).toBeGreaterThan(40);
  expect(await messageScrollGap(page)).toBeLessThan(28);

  await sendAndWaitForReply(
    page,
    'Final long session check after many turns.',
    'Fake provider reply: Final long session check after many turns.'
  );
  expect(await messageScrollGap(page)).toBeLessThan(28);

  await closeAndCleanup(app, dataDir);
});

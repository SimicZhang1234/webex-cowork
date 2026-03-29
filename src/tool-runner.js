const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { browserSessions } = require('./browser-session');
const { createNullLogger } = require('./logger');
const { commandLine, isWithinRoots } = require('./utils');

function tool(name, description, properties = {}, required = []) {
  return {
    type: 'function',
    name,
    description,
    parameters: {
      type: 'object',
      properties,
      required,
      additionalProperties: false
    }
  };
}

const TOOL_DEFINITIONS = [
  tool('list_files', 'List files under a local root directory.', {
    root: { type: 'string' },
    cwd: { type: 'string' },
    pattern: { type: 'string' },
    max_entries: { type: 'integer' }
  }),
  tool('search_files', 'Search text content across local files and return matching lines.', {
    root: { type: 'string' },
    cwd: { type: 'string' },
    pattern: { type: 'string' },
    is_regex: { type: 'boolean' },
    case_sensitive: { type: 'boolean' },
    file_glob: { type: 'string' },
    max_matches: { type: 'integer' }
  }, ['pattern']),
  tool('read_file', 'Read a UTF-8 text file from local disk.', {
    path: { type: 'string' },
    cwd: { type: 'string' },
    start_line: { type: 'integer' },
    end_line: { type: 'integer' },
    max_bytes: { type: 'integer' }
  }, ['path']),
  tool('write_file', 'Create or overwrite a local UTF-8 text file.', {
    path: { type: 'string' },
    cwd: { type: 'string' },
    content: { type: 'string' }
  }, ['path', 'content']),
  tool('apply_patch', 'Apply exact text replacements to a local file or overwrite it with new content.', {
    path: { type: 'string' },
    cwd: { type: 'string' },
    create_if_missing: { type: 'boolean' },
    new_content: { type: 'string' },
    replacements: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          search: { type: 'string' },
          replace: { type: 'string' },
          replace_all: { type: 'boolean' }
        },
        required: ['search', 'replace'],
        additionalProperties: false
      }
    }
  }, ['path']),
  tool('exec_command', 'Run a local command for inspection, coding, debugging, git, or launcher tasks.', {
    command: { type: 'string' },
    args: { type: 'array', items: { type: 'string' } },
    cwd: { type: 'string' },
    timeout_ms: { type: 'integer' }
  }, ['command']),
  tool('browser_open', 'Open a URL in a persistent Chrome or Chromium browser session.', {
    url: { type: 'string' }
  }, ['url']),
  tool('browser_snapshot', 'Capture a text snapshot of the current page.', {
    max_elements: { type: 'integer' },
    max_text: { type: 'integer' }
  }),
  tool('browser_click', 'Click the first element that matches a selector in the active browser page.', {
    selector: { type: 'string' }
  }, ['selector']),
  tool('browser_type', 'Fill a text field or textarea in the active browser page.', {
    selector: { type: 'string' },
    text: { type: 'string' },
    clear_first: { type: 'boolean' },
    press_enter: { type: 'boolean' }
  }, ['selector', 'text']),
  tool('browser_press', 'Press a keyboard key in the active browser page.', {
    key: { type: 'string' }
  }, ['key']),
  tool('browser_wait_for', 'Wait for a selector or body text to appear in the active browser page.', {
    selector: { type: 'string' },
    text: { type: 'string' },
    timeout_ms: { type: 'integer' }
  }),
  tool('browser_eval', 'Evaluate a JavaScript expression in the active browser page.', {
    expression: { type: 'string' }
  }, ['expression']),
  tool('browser_close', 'Close the active browser page for the current thread.')
];

function resolveRequestedPath(requestedPath, cwd) {
  return path.isAbsolute(requestedPath) ? path.resolve(requestedPath) : path.resolve(cwd || process.cwd(), requestedPath);
}

function safeRoot(argsRoot, argsCwd, projectRoot) {
  return resolveRequestedPath(argsRoot || '.', argsCwd ? path.resolve(argsCwd) : projectRoot);
}

function ensurePathAllowed(targetPath, thread, toolName, customPrefix = 'Path') {
  const allowedRoots = thread.soul?.allowedRoots || [];
  if (!isWithinRoots(targetPath, allowedRoots)) {
    return { ok: false, toolName, error: `${customPrefix} is outside allowed roots: ${targetPath}` };
  }
  return null;
}

function matchRule(rule, command, args, cwd) {
  if (!rule || rule.type !== 'exec_command') {
    return false;
  }
  const commandMatches = String(rule.command || '').toLowerCase() === String(command || '').toLowerCase();
  const argsMatches = JSON.stringify(rule.args || []) === JSON.stringify((args || []).map((item) => String(item)));
  const cwdMatches = !rule.cwdPrefix || path.resolve(cwd).toLowerCase().startsWith(path.resolve(rule.cwdPrefix).toLowerCase());
  return commandMatches && argsMatches && cwdMatches;
}

function getRiskInfo(command, args) {
  const fullCommand = commandLine(command, args).toLowerCase();
  const dangerousFragments = ['rm ', ' rmdir', 'del ', 'remove-item', 'move-item', 'shutdown', 'restart-computer', 'format ', 'diskpart', 'git push', 'curl ', 'invoke-webrequest'];
  const matched = dangerousFragments.find((fragment) => fullCommand.includes(fragment));
  return { dangerous: Boolean(matched), reason: matched ? `Matched high-risk fragment: ${matched}` : '' };
}

function collectOutput(buffer, chunk, maxBytes) {
  const nextBuffer = Buffer.concat([buffer, Buffer.from(chunk)]);
  return nextBuffer.length <= maxBytes ? nextBuffer : nextBuffer.subarray(0, maxBytes);
}

function recentOutputLines(text, prefix, maxLines = 3) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-maxLines)
    .map((line) => `${prefix}: ${line}`);
}

function shouldResolveOnSpawn(command, args) {
  const executable = path.basename(String(command || '')).toLowerCase();
  if (executable === 'explorer.exe') {
    return true;
  }
  return executable === 'cmd.exe' && String(args[0] || '').toLowerCase() === '/c' && String(args[1] || '').toLowerCase() === 'start';
}

function cancellationResult(toolName, command = '', args = [], cwd = '') {
  return { ok: false, cancelled: true, toolName, error: 'Execution cancelled.', command, args, cwd };
}

function normalizeContext(context = {}) {
  return {
    projectRoot: context.projectRoot || process.cwd(),
    dataDir: context.dataDir || context.store?.dataDir || process.cwd(),
    requestApproval: context.requestApproval || (async () => ({ approved: false, scope: 'once' })),
    store: context.store || {
      getGlobalRules: () => [],
      addGlobalRule: () => [],
      addThreadAutoApproveRule: () => null,
      dataDir: process.cwd()
    },
    isCancelled: context.isCancelled || (() => false),
    registerCancelable: context.registerCancelable || (() => () => {}),
    setRuntime: context.setRuntime || (() => {}),
    logger: context.logger || createNullLogger()
  };
}

function summarizeForLog(value, maxLength = 280) {
  try {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return text.length <= maxLength ? text : `${text.slice(0, maxLength - 3)}...`;
  } catch (_error) {
    return String(value);
  }
}

function maybeGlobRegex(pattern) {
  if (!pattern) {
    return null;
  }
  const escaped = String(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(escaped, 'i');
}

function walkFiles(rootPath, maxEntries = 400) {
  const results = [];
  const queue = [rootPath];
  while (queue.length && results.length < maxEntries) {
    const currentPath = queue.shift();
    for (const entry of fs.readdirSync(currentPath, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') {
        continue;
      }
      const absolutePath = path.join(currentPath, entry.name);
      if (entry.isDirectory()) {
        queue.push(absolutePath);
      } else if (entry.isFile()) {
        results.push(absolutePath);
      }
      if (results.length >= maxEntries) {
        break;
      }
    }
  }
  return results;
}

function looksLikeText(buffer) {
  return ![...buffer].includes(0);
}

function setRuntime(context, phase, summary, toolName, commandLine = '', canCancel = true, approvalRequest = null) {
  context.setRuntime({
    phase,
    summary,
    toolName,
    commandLine,
    progressText: summary,
    canCancel,
    approvalRequest
  });
}

async function listFilesTool(args, thread, context) {
  if (context.isCancelled()) {
    return cancellationResult('list_files');
  }
  const rootPath = safeRoot(args.root, args.cwd, context.projectRoot);
  const allowedError = ensurePathAllowed(rootPath, thread, 'list_files');
  if (allowedError) {
    return allowedError;
  }
  const maxEntries = Math.max(1, Math.min(Number(args.max_entries) || 200, 1000));
  const pathFilter = maybeGlobRegex(args.pattern);
  setRuntime(context, 'executing', `Listing files under ${path.basename(rootPath)}...`, 'list_files', rootPath);
  if (!fs.existsSync(rootPath)) {
    return { ok: false, toolName: 'list_files', error: `Directory does not exist: ${rootPath}` };
  }
  const files = walkFiles(rootPath, maxEntries * 3).filter((filePath) => !pathFilter || pathFilter.test(filePath));
  return { ok: true, toolName: 'list_files', root: rootPath, files: files.slice(0, maxEntries) };
}

async function searchFilesTool(args, thread, context) {
  if (context.isCancelled()) {
    return cancellationResult('search_files');
  }
  const rootPath = safeRoot(args.root, args.cwd, context.projectRoot);
  const allowedError = ensurePathAllowed(rootPath, thread, 'search_files');
  if (allowedError) {
    return allowedError;
  }
  const maxMatches = Math.max(1, Math.min(Number(args.max_matches) || 50, 300));
  const matcher = args.is_regex ? new RegExp(args.pattern, args.case_sensitive ? 'g' : 'gi') : null;
  const pathFilter = maybeGlobRegex(args.file_glob);
  const results = [];
  setRuntime(context, 'executing', `Searching files for ${args.pattern}...`, 'search_files', rootPath);
  if (!fs.existsSync(rootPath)) {
    return { ok: false, toolName: 'search_files', error: `Directory does not exist: ${rootPath}` };
  }
  for (const filePath of walkFiles(rootPath, 2000)) {
    if (results.length >= maxMatches || context.isCancelled()) {
      break;
    }
    if (pathFilter && !pathFilter.test(filePath)) {
      continue;
    }
    const stats = fs.statSync(filePath);
    if (stats.size > 1024 * 1024) {
      continue;
    }
    const sample = fs.readFileSync(filePath);
    if (!looksLikeText(sample.subarray(0, Math.min(sample.length, 800)))) {
      continue;
    }
    const lines = sample.toString('utf8').split(/\r?\n/);
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const line = lines[lineIndex];
      const matched = matcher ? matcher.test(line) : args.case_sensitive ? line.includes(args.pattern) : line.toLowerCase().includes(String(args.pattern).toLowerCase());
      if (!matched) {
        if (matcher) {
          matcher.lastIndex = 0;
        }
        continue;
      }
      if (matcher) {
        matcher.lastIndex = 0;
      }
      results.push({ path: filePath, line: lineIndex + 1, text: line.trim() });
      if (results.length >= maxMatches) {
        break;
      }
    }
  }
  return { ok: true, toolName: 'search_files', root: rootPath, matches: results };
}

async function readFileTool(args, thread, context) {
  if (context.isCancelled()) {
    return cancellationResult('read_file');
  }
  const cwd = args.cwd ? path.resolve(args.cwd) : process.cwd();
  const filePath = resolveRequestedPath(args.path, cwd);
  const allowedError = ensurePathAllowed(filePath, thread, 'read_file');
  if (allowedError) {
    return allowedError;
  }
  setRuntime(context, 'executing', `Reading ${path.basename(filePath)}...`, 'read_file', filePath);
  if (!fs.existsSync(filePath)) {
    return { ok: false, toolName: 'read_file', error: `File does not exist: ${filePath}` };
  }
  const maxBytes = Math.max(256, Math.min(Number(args.max_bytes) || 12000, 64000));
  const rawText = fs.readFileSync(filePath, 'utf8');
  const lines = rawText.split(/\r?\n/);
  const startLine = Number(args.start_line) > 0 ? Number(args.start_line) : 1;
  const endLine = Number(args.end_line) >= startLine ? Number(args.end_line) : lines.length;
  const slicedText = lines.slice(startLine - 1, endLine).join('\n');
  return {
    ok: true,
    toolName: 'read_file',
    path: filePath,
    startLine,
    endLine,
    truncated: Buffer.byteLength(slicedText, 'utf8') > maxBytes,
    content: Buffer.from(slicedText, 'utf8').subarray(0, maxBytes).toString('utf8')
  };
}

async function writeFileTool(args, thread, context) {
  if (context.isCancelled()) {
    return cancellationResult('write_file');
  }
  const cwd = args.cwd ? path.resolve(args.cwd) : context.projectRoot;
  const filePath = resolveRequestedPath(args.path, cwd);
  const allowedError = ensurePathAllowed(filePath, thread, 'write_file');
  if (allowedError) {
    return allowedError;
  }
  setRuntime(context, 'executing', `Writing ${path.basename(filePath)}...`, 'write_file', filePath, false);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, String(args.content || ''), 'utf8');
  return { ok: true, toolName: 'write_file', path: filePath, bytesWritten: Buffer.byteLength(String(args.content || ''), 'utf8') };
}

async function applyPatchTool(args, thread, context) {
  if (context.isCancelled()) {
    return cancellationResult('apply_patch');
  }
  const cwd = args.cwd ? path.resolve(args.cwd) : context.projectRoot;
  const filePath = resolveRequestedPath(args.path, cwd);
  const allowedError = ensurePathAllowed(filePath, thread, 'apply_patch');
  if (allowedError) {
    return allowedError;
  }
  setRuntime(context, 'executing', `Patching ${path.basename(filePath)}...`, 'apply_patch', filePath, false);
  const fileExists = fs.existsSync(filePath);
  if (!fileExists && !args.create_if_missing && typeof args.new_content !== 'string') {
    return { ok: false, toolName: 'apply_patch', error: `File does not exist: ${filePath}` };
  }
  const originalContent = fileExists ? fs.readFileSync(filePath, 'utf8') : '';
  let nextContent = originalContent;
  let appliedReplacements = 0;
  if (typeof args.new_content === 'string') {
    nextContent = args.new_content;
  } else {
    const replacements = Array.isArray(args.replacements) ? args.replacements : [];
    if (!replacements.length) {
      return { ok: false, toolName: 'apply_patch', error: 'No replacements or new_content were provided.' };
    }
    for (const replacement of replacements) {
      const search = String(replacement.search);
      const replace = String(replacement.replace);
      if (!nextContent.includes(search)) {
        return { ok: false, toolName: 'apply_patch', error: `Replacement text was not found in ${filePath}: ${search.slice(0, 80)}` };
      }
      if (replacement.replace_all) {
        const count = nextContent.split(search).length - 1;
        nextContent = nextContent.split(search).join(replace);
        appliedReplacements += count;
      } else {
        nextContent = nextContent.replace(search, replace);
        appliedReplacements += 1;
      }
    }
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, nextContent, 'utf8');
  return { ok: true, toolName: 'apply_patch', path: filePath, created: !fileExists, replacementsApplied: appliedReplacements, bytesWritten: Buffer.byteLength(nextContent, 'utf8') };
}

async function execCommandTool(args, thread, context) {
  const command = String(args.command || '').trim();
  const execArgs = Array.isArray(args.args) ? args.args.map((item) => String(item)) : [];
  const cwd = path.resolve(args.cwd || context.projectRoot);
  const timeoutMs = Math.max(1000, Math.min(Number(args.timeout_ms) || Number(thread.settings?.commandTimeoutMs) || 45000, 3600000));
  if (context.isCancelled()) {
    return cancellationResult('exec_command', command, execArgs, cwd);
  }
  if (!command) {
    return { ok: false, toolName: 'exec_command', error: 'Command is required.' };
  }
  const allowedError = ensurePathAllowed(cwd, thread, 'exec_command', 'Working directory');
  if (allowedError) {
    return allowedError;
  }
  const blockedFragments = thread.soul?.blockedCommands || [];
  const fullCommand = commandLine(command, execArgs);
  const blockedFragment = blockedFragments.find((fragment) => fullCommand.toLowerCase().includes(String(fragment).toLowerCase()));
  if (blockedFragment) {
    return { ok: false, toolName: 'exec_command', error: `Soul blocked this command because it matched: ${blockedFragment}` };
  }
  const globalRule = context.store.getGlobalRules().find((rule) => matchRule(rule, command, execArgs, cwd));
  const threadRule = (thread.autoApproveRules || []).find((rule) => matchRule(rule, command, execArgs, cwd));
  const matchedRule = threadRule || globalRule;
  const risk = getRiskInfo(command, execArgs);
  const approvalPayload = {
    threadId: thread.id,
    toolName: 'exec_command',
    command,
    args: execArgs,
    cwd,
    timeoutMs,
    commandLine: fullCommand,
    dangerous: risk.dangerous,
    dangerReason: risk.reason
  };
  if (matchedRule) {
    context.logger.info('Command matched an auto-allow rule.', {
      commandLine: fullCommand,
      cwd
    });
  }
  if (!matchedRule) {
    context.logger.info('Command requires approval.', {
      commandLine: fullCommand,
      cwd,
      timeoutMs,
      dangerous: risk.dangerous
    });
    setRuntime(context, 'awaiting_approval', 'Allow this command before execution.', 'exec_command', fullCommand, true, approvalPayload);
    const approval = await context.requestApproval(approvalPayload);
    if (approval?.cancelled || context.isCancelled()) {
      context.logger.warn('Command approval was cancelled.', {
        commandLine: fullCommand
      });
      return cancellationResult('exec_command', command, execArgs, cwd);
    }
    if (!approval?.approved) {
      context.logger.warn('Command approval was denied.', {
        commandLine: fullCommand
      });
      return { ok: false, toolName: 'exec_command', error: 'User denied command approval.' };
    }
    context.logger.info('Command approval was granted.', {
      commandLine: fullCommand,
      scope: approval.scope || 'once'
    });
    if (!risk.dangerous && approval.scope === 'thread') {
      context.store.addThreadAutoApproveRule(thread.id, { type: 'exec_command', command, args: execArgs, cwdPrefix: cwd });
    }
    if (!risk.dangerous && approval.scope === 'global') {
      context.store.addGlobalRule({ type: 'exec_command', command, args: execArgs, cwdPrefix: cwd });
    }
  }
  context.setRuntime({
    phase: 'executing',
    summary: `Executing ${command}...`,
    modelStep: '',
    toolName: 'exec_command',
    commandLine: fullCommand,
    progressText: fullCommand,
    detailLines: ['process started', fullCommand],
    canCancel: true,
    approvalRequest: null
  });
  context.logger.info('Starting command execution.', {
    commandLine: fullCommand,
    cwd,
    timeoutMs
  });
  return new Promise((resolve) => {
    let stdout = Buffer.alloc(0);
    let stderr = Buffer.alloc(0);
    let settled = false;
    let cancelledByUser = false;
    let lastRuntimeUpdate = 0;
    const resolveOnSpawn = shouldResolveOnSpawn(command, execArgs);
    const pushRuntimeProgress = (force = false) => {
      if (settled) {
        return;
      }
      const now = Date.now();
      if (!force && now - lastRuntimeUpdate < 180) {
        return;
      }
      lastRuntimeUpdate = now;
      const stdoutText = stdout.toString('utf8');
      const stderrText = stderr.toString('utf8');
      const previewLines = [
        ...recentOutputLines(stdoutText, 'stdout', 3),
        ...recentOutputLines(stderrText, 'stderr', 2)
      ].slice(-5);
      const progressText = previewLines[previewLines.length - 1] || fullCommand;
      context.setRuntime({
        phase: 'executing',
        summary: previewLines.length ? 'Streaming command output...' : `Executing ${command}...`,
        modelStep: previewLines.length ? progressText : '',
        toolName: 'exec_command',
        commandLine: fullCommand,
        progressText,
        detailLines: previewLines.length ? previewLines : ['process started', fullCommand],
        canCancel: true,
        approvalRequest: null
      });
    };
    const child = spawn(command, execArgs, {
      cwd,
      detached: resolveOnSpawn,
      shell: false,
      stdio: resolveOnSpawn ? 'ignore' : 'pipe',
      windowsHide: true
    });
    const unregisterCancelable = context.registerCancelable(() => {
      cancelledByUser = true;
      child.kill();
    });
    const finish = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      unregisterCancelable();
      resolve({ toolName: 'exec_command', ...result });
    };
    if (resolveOnSpawn) {
      child.on('spawn', () => {
        child.unref();
        context.logger.info('Command resolved on spawn.', {
          commandLine: fullCommand
        });
        finish({ ok: true, launched: true, exitCode: 0, command, args: execArgs, cwd, stdout: '', stderr: '', commandLine: fullCommand });
      });
      child.on('error', (error) => {
        context.logger.error('Command failed before spawn completion.', {
          commandLine: fullCommand,
          error
        });
        finish({ ok: false, error: error.message, command, args: execArgs, cwd, stdout: '', stderr: '', commandLine: fullCommand });
      });
      return;
    }
    child.stdout.on('data', (chunk) => {
      stdout = collectOutput(stdout, chunk, 32000);
      pushRuntimeProgress();
    });
    child.stderr.on('data', (chunk) => {
      stderr = collectOutput(stderr, chunk, 32000);
      pushRuntimeProgress();
    });
    const timer = setTimeout(() => {
      child.kill();
      context.logger.warn('Command timed out.', {
        commandLine: fullCommand,
        timeoutMs
      });
      finish({ ok: false, error: `Command timed out after ${timeoutMs}ms.`, command, args: execArgs, cwd, stdout: stdout.toString('utf8'), stderr: stderr.toString('utf8') });
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      context.logger.error('Command failed to start.', {
        commandLine: fullCommand,
        cwd,
        error
      });
      finish({ ok: false, error: error.message, command, args: execArgs, cwd, stdout: stdout.toString('utf8'), stderr: stderr.toString('utf8') });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
       pushRuntimeProgress(true);
      if (cancelledByUser || context.isCancelled()) {
        context.logger.warn('Command was cancelled.', {
          commandLine: fullCommand
        });
        finish({ ok: false, cancelled: true, error: 'Execution cancelled.', command, args: execArgs, cwd, stdout: stdout.toString('utf8'), stderr: stderr.toString('utf8'), commandLine: fullCommand });
        return;
      }
      context.logger.info('Command finished.', {
        commandLine: fullCommand,
        exitCode: code,
        stdoutPreview: summarizeForLog(stdout.toString('utf8')),
        stderrPreview: summarizeForLog(stderr.toString('utf8'))
      });
      finish({ ok: code === 0, exitCode: code, command, args: execArgs, cwd, stdout: stdout.toString('utf8'), stderr: stderr.toString('utf8'), commandLine: fullCommand });
    });
  });
}

function browserOptions(context) {
  const rawValue = String(process.env.WEBEX_COWORK_BROWSER_HEADLESS || process.env.CI || '').toLowerCase();
  return {
    dataDir: context.dataDir,
    headless: rawValue === '1' || rawValue === 'true'
  };
}

async function browserOpenTool(args, thread, context) {
  setRuntime(context, 'executing', `Opening ${args.url}...`, 'browser_open', args.url);
  return { ok: true, toolName: 'browser_open', ...(await browserSessions.open(thread.id, { url: args.url, ...browserOptions(context) })) };
}

async function browserSnapshotTool(args, thread, context) {
  setRuntime(context, 'executing', 'Reading the active browser page...', 'browser_snapshot');
  return {
    ok: true,
    toolName: 'browser_snapshot',
    ...(await browserSessions.snapshot(thread.id, {
      maxElements: Number(args.max_elements) || 30,
      maxText: Number(args.max_text) || 4000,
      ...browserOptions(context)
    }))
  };
}

async function browserClickTool(args, thread, context) {
  setRuntime(context, 'executing', `Clicking ${args.selector}...`, 'browser_click', args.selector);
  return { toolName: 'browser_click', ...(await browserSessions.click(thread.id, { selector: args.selector, ...browserOptions(context) })) };
}

async function browserTypeTool(args, thread, context) {
  setRuntime(context, 'executing', `Typing into ${args.selector}...`, 'browser_type', args.selector);
  return {
    toolName: 'browser_type',
    ...(await browserSessions.type(thread.id, {
      selector: args.selector,
      text: args.text,
      clearFirst: args.clear_first !== false,
      pressEnter: Boolean(args.press_enter),
      ...browserOptions(context)
    }))
  };
}

async function browserPressTool(args, thread, context) {
  setRuntime(context, 'executing', `Pressing ${args.key} in the browser...`, 'browser_press', args.key);
  return { toolName: 'browser_press', ...(await browserSessions.press(thread.id, { key: args.key, ...browserOptions(context) })) };
}

async function browserWaitForTool(args, thread, context) {
  setRuntime(context, 'executing', 'Waiting for the browser page to update...', 'browser_wait_for', args.selector || args.text || '');
  return {
    toolName: 'browser_wait_for',
    ...(await browserSessions.waitFor(thread.id, {
      selector: args.selector,
      text: args.text,
      timeoutMs: Math.max(1000, Math.min(Number(args.timeout_ms) || 30000, 300000)),
      ...browserOptions(context)
    }))
  };
}

async function browserEvalTool(args, thread, context) {
  setRuntime(context, 'executing', 'Evaluating browser script...', 'browser_eval', args.expression);
  return {
    toolName: 'browser_eval',
    ...(await browserSessions.evaluate(thread.id, { expression: args.expression, ...browserOptions(context) }))
  };
}

async function browserCloseTool(_args, thread) {
  return { toolName: 'browser_close', ...(await browserSessions.close(thread.id)) };
}

async function runToolCall(call, thread, context) {
  const safeContext = normalizeContext(context);
  const args = call.arguments || {};
  safeContext.logger.info('Tool requested.', {
    threadId: thread.id,
    toolName: call.name,
    arguments: summarizeForLog(args)
  });

  let result;
  if (call.name === 'list_files') {
    result = await listFilesTool(args, thread, safeContext);
  } else if (call.name === 'search_files') {
    result = await searchFilesTool(args, thread, safeContext);
  } else if (call.name === 'read_file') {
    result = await readFileTool(args, thread, safeContext);
  } else if (call.name === 'write_file') {
    result = await writeFileTool(args, thread, safeContext);
  } else if (call.name === 'apply_patch') {
    result = await applyPatchTool(args, thread, safeContext);
  } else if (call.name === 'exec_command') {
    result = await execCommandTool(args, thread, safeContext);
  } else if (call.name === 'browser_open') {
    result = await browserOpenTool(args, thread, safeContext);
  } else if (call.name === 'browser_snapshot') {
    result = await browserSnapshotTool(args, thread, safeContext);
  } else if (call.name === 'browser_click') {
    result = await browserClickTool(args, thread, safeContext);
  } else if (call.name === 'browser_type') {
    result = await browserTypeTool(args, thread, safeContext);
  } else if (call.name === 'browser_press') {
    result = await browserPressTool(args, thread, safeContext);
  } else if (call.name === 'browser_wait_for') {
    result = await browserWaitForTool(args, thread, safeContext);
  } else if (call.name === 'browser_eval') {
    result = await browserEvalTool(args, thread, safeContext);
  } else if (call.name === 'browser_close') {
    result = await browserCloseTool(args, thread, safeContext);
  } else {
    result = { ok: false, toolName: call.name, error: `Unknown tool: ${call.name}` };
  }

  if (result.ok) {
    safeContext.logger.info('Tool finished.', {
      threadId: thread.id,
      toolName: call.name
    });
  } else if (!result.cancelled) {
    safeContext.logger.warn('Tool returned an error result.', {
      threadId: thread.id,
      toolName: call.name,
      error: result.error || 'Unknown tool error'
    });
  }

  return result;
}

module.exports = {
  TOOL_DEFINITIONS,
  runToolCall,
  __internal: {
    shouldResolveOnSpawn
  }
};

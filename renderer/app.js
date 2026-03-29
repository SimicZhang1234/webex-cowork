const THREAD_ITEM_HEIGHT = 124;
const THREAD_BUFFER = 6;
const TIMEOUT_PRESETS = [
  { value: 15000, label: 'short' },
  { value: 45000, label: 'normal' },
  { value: 120000, label: 'long' }
];

const state = {
  threads: [],
  activeThreadId: null,
  activeThread: null,
  appInfo: null,
  sending: false,
  editingTitle: false,
  setupRequired: false,
  initialDataLoaded: false,
  headerMenuOpen: false
};

const animatedTextRegistry = new Map();
const loopingTextRegistry = new Map();

const ui = {
  setupOverlay: document.getElementById('setup-overlay'),
  setupApiKey: document.getElementById('setup-api-key'),
  setupProxyUrl: document.getElementById('setup-proxy-url'),
  setupModel: document.getElementById('setup-model'),
  setupContinueButton: document.getElementById('setup-continue-button'),
  setupStatus: document.getElementById('setup-status'),
  threadList: document.getElementById('thread-list'),
  threadListCanvas: document.getElementById('thread-list-canvas'),
  newThreadButton: document.getElementById('new-thread-button'),
  threadTitle: document.getElementById('thread-title'),
  renameThreadInput: document.getElementById('rename-thread-input'),
  renameThreadButton: document.getElementById('rename-thread-button'),
  renameThreadSaveButton: document.getElementById('rename-thread-save-button'),
  renameThreadCancelButton: document.getElementById('rename-thread-cancel-button'),
  threadStatePill: document.getElementById('thread-state-pill'),
  threadStateSummary: document.getElementById('thread-state-summary'),
  headerMenuButton: document.getElementById('header-menu-button'),
  headerMenu: document.getElementById('header-menu'),
  appLoadingOverlay: document.getElementById('app-loading-overlay'),
  appLoadingStatus: document.getElementById('app-loading-status'),
  messages: document.getElementById('messages'),
  composerForm: document.getElementById('composer-form'),
  composerInput: document.getElementById('composer-input'),
  composerModeLine: document.getElementById('composer-mode-line'),
  sendButton: document.getElementById('send-button'),
  openSettingsModalButton: document.getElementById('open-settings-modal-button'),
  signOutButton: document.getElementById('sign-out-button'),
  quitButton: document.getElementById('quit-button'),
  settingsModalBackdrop: document.getElementById('settings-modal-backdrop'),
  closeSettingsModalButton: document.getElementById('close-settings-modal-button'),
  soulName: document.getElementById('soul-name'),
  soulInstructions: document.getElementById('soul-instructions'),
  soulRoots: document.getElementById('soul-roots'),
  soulBlocked: document.getElementById('soul-blocked'),
  activityList: document.getElementById('activity-list'),
  saveSettingsButton: document.getElementById('save-settings-button'),
  firstRunNotice: document.getElementById('first-run-notice'),
  appApiKey: document.getElementById('app-api-key'),
  appProxyUrl: document.getElementById('app-proxy-url'),
  appModel: document.getElementById('app-model'),
  sessionProvider: document.getElementById('session-provider'),
  sessionDataDir: document.getElementById('session-data-dir'),
  sessionApiKey: document.getElementById('session-api-key')
};

ui.settingsEffortButtons = [...document.querySelectorAll('[data-setting="effort"]')];
ui.settingsTimeoutButtons = [...document.querySelectorAll('[data-setting="timeout"]')];

const markdownRenderer = new marked.Renderer();
const originalLinkRenderer = markdownRenderer.link.bind(markdownRenderer);
markdownRenderer.link = ({ href, title, tokens }) => {
  const html = originalLinkRenderer({ href, title, tokens });
  return html.replace('<a ', '<a target="_blank" rel="noreferrer noopener" ');
};

marked.setOptions({
  gfm: true,
  breaks: true,
  renderer: markdownRenderer
});

function joinLines(value) {
  return Array.isArray(value) ? value.join('\n') : '';
}

function threadTimeLabel(isoTime) {
  if (!isoTime) {
    return '';
  }
  return new Date(isoTime).toLocaleString();
}

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderMarkdown(text) {
  const rawHtml = marked.parse(String(text || ''));
  return DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true },
    ADD_ATTR: ['target', 'rel']
  });
}

function needsApiSetup() {
  return state.appInfo?.provider === 'openai' && !state.appInfo?.hasStoredApiKey;
}

function setSetupRequired(required) {
  state.setupRequired = Boolean(required);
  document.body.setAttribute('data-setup-required', required ? 'true' : 'false');
  ui.setupOverlay.classList.toggle('hidden', !required);
}

function syncConnectionInputs() {
  const appSettings = state.appInfo?.appSettings || {};
  const model = appSettings.model || state.appInfo?.model || 'gpt-5.4';
  const proxyUrl = appSettings.proxyUrl || state.appInfo?.defaultProxyUrl || '';
  ui.appApiKey.value = appSettings.apiKey || '';
  ui.appProxyUrl.value = proxyUrl;
  ui.appModel.value = model;
  ui.setupApiKey.value = appSettings.apiKey || '';
  ui.setupProxyUrl.value = proxyUrl;
  ui.setupModel.value = model;
}

function timeoutPresetFor(timeoutMs) {
  const numericTimeout = Number(timeoutMs);
  if (!Number.isFinite(numericTimeout)) {
    return String(TIMEOUT_PRESETS[1].value);
  }

  let closest = TIMEOUT_PRESETS[0];
  let smallestDelta = Math.abs(numericTimeout - closest.value);
  for (const preset of TIMEOUT_PRESETS.slice(1)) {
    const delta = Math.abs(numericTimeout - preset.value);
    if (delta < smallestDelta) {
      closest = preset;
      smallestDelta = delta;
    }
  }
  return String(closest.value);
}

function shortText(text, maxLength = 72) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length <= maxLength ? clean : `${clean.slice(0, Math.max(0, maxLength - 3))}...`;
}

function setSegmentSelection(buttons, nextValue) {
  buttons.forEach((button) => {
    button.classList.toggle('active', button.dataset.value === String(nextValue));
  });
}

function activeSegmentValue(buttons, fallback) {
  return buttons.find((button) => button.classList.contains('active'))?.dataset.value || fallback;
}

function isSettingsModalOpen() {
  return !ui.settingsModalBackdrop.classList.contains('hidden');
}

function closeHeaderMenu() {
  state.headerMenuOpen = false;
  ui.headerMenu.classList.add('hidden');
  ui.headerMenuButton.classList.remove('active');
}

function toggleHeaderMenu() {
  state.headerMenuOpen = !state.headerMenuOpen;
  ui.headerMenu.classList.toggle('hidden', !state.headerMenuOpen);
  ui.headerMenuButton.classList.toggle('active', state.headerMenuOpen);
}

function openSettingsModal() {
  closeHeaderMenu();
  renderSoul();
  ui.settingsModalBackdrop.classList.remove('hidden');
  ui.appApiKey.focus();
}

function stopAnimatedText(key) {
  const existing = animatedTextRegistry.get(key);
  if (!existing) {
    return;
  }

  if (existing.timer) {
    clearInterval(existing.timer);
  }
  animatedTextRegistry.delete(key);
}

function closeSettingsModal() {
  ui.settingsModalBackdrop.classList.add('hidden');
}

function stopLoopingText(key) {
  const existing = loopingTextRegistry.get(key);
  if (!existing) {
    return;
  }

  if (existing.timer) {
    clearInterval(existing.timer);
  }
  loopingTextRegistry.delete(key);
}

function setLoopingFrames(key, element, framesOrFactory, intervalMs = 140) {
  const resolveFrames = () =>
    (typeof framesOrFactory === 'function' ? framesOrFactory() : framesOrFactory).map((frame) => String(frame || ''));

  const initialFrames = resolveFrames();
  if (!element || !Array.isArray(initialFrames) || !initialFrames.length) {
    stopLoopingText(key);
    return;
  }

  stopLoopingText(key);
  let frameIndex = 0;
  element.textContent = initialFrames[0];
  const timer = setInterval(() => {
    const latest = loopingTextRegistry.get(key);
    if (!latest || !latest.element?.isConnected) {
      stopLoopingText(key);
      return;
    }

    latest.frames = resolveFrames();
    frameIndex = (frameIndex + 1) % latest.frames.length;
    latest.element.textContent = latest.frames[frameIndex];
    if (key.startsWith('inline-runtime')) {
      scrollMessagesToBottom();
    }
  }, intervalMs);

  loopingTextRegistry.set(key, {
    element,
    frames: initialFrames,
    timer
  });
}

function setAnimatedText(key, element, text) {
  const nextText = String(text || '');
  if (!element) {
    stopAnimatedText(key);
    return;
  }

  const existing = animatedTextRegistry.get(key);
  if (existing?.target === nextText && existing.element === element) {
    return;
  }

  if (existing?.timer) {
    clearInterval(existing.timer);
  }

  const prefixLength =
    existing && nextText.startsWith(existing.displayed || '') ? (existing.displayed || '').length : 0;
  const entry = {
    element,
    target: nextText,
    displayed: nextText.slice(0, prefixLength),
    timer: null
  };
  animatedTextRegistry.set(key, entry);
  element.textContent = entry.displayed;

  if (!nextText) {
    element.textContent = '';
    animatedTextRegistry.set(key, { ...entry, displayed: '', timer: null });
    return;
  }

  if (prefixLength >= nextText.length) {
    element.textContent = nextText;
    animatedTextRegistry.set(key, { ...entry, displayed: nextText, timer: null });
    return;
  }

  let index = prefixLength;
  entry.timer = setInterval(() => {
    const latest = animatedTextRegistry.get(key);
    if (!latest || latest.target !== nextText) {
      clearInterval(entry.timer);
      return;
    }

    if (!latest.element || !latest.element.isConnected) {
      clearInterval(entry.timer);
      animatedTextRegistry.delete(key);
      return;
    }

    index = Math.min(nextText.length, index + 2);
    latest.displayed = nextText.slice(0, index);
    latest.element.textContent = latest.displayed;
    if (key.startsWith('inline-runtime')) {
      scrollMessagesToBottom();
    }

    if (index >= nextText.length) {
      clearInterval(entry.timer);
      latest.timer = null;
    }
  }, 18);
}

function setBootState(message) {
  if (ui.appLoadingStatus) {
    ui.appLoadingStatus.textContent = message;
  }
}

function finishBootState() {
  document.body.setAttribute('data-app-ready', 'true');
}

function failBootState(message) {
  if (ui.appLoadingStatus) {
    ui.appLoadingStatus.textContent = message;
  }
}

function isAnimatedRuntimePhase(phase) {
  return ['thinking', 'executing'].includes(phase);
}

function scrollMessagesToBottom() {
  if (!ui.messages) {
    return;
  }

  requestAnimationFrame(() => {
    ui.messages.scrollTop = ui.messages.scrollHeight;
  });
}

function autoResizeTextarea(element, minHeight = 52, maxHeight = 168) {
  if (!element) {
    return;
  }

  element.style.height = 'auto';
  const nextHeight = Math.max(minHeight, Math.min(element.scrollHeight, maxHeight));
  element.style.height = `${nextHeight}px`;
  element.style.overflowY = element.scrollHeight > maxHeight ? 'auto' : 'hidden';
}

function getRuntime() {
  return state.activeThread?.runtime || {
    phase: 'idle',
    summary: '',
    modelStep: '',
    toolName: '',
    commandLine: '',
    progressText: '',
    detailLines: [],
    startedAt: null,
    canCancel: false,
    approvalRequest: null
  };
}

function isThreadBusy() {
  return state.activeThread?.status === 'running';
}

function buildRuntimeDetailEntries(runtime) {
  const approval = runtime.approvalRequest;
  const details = [];
  if (runtime.toolName) {
    details.push({ label: 'tool', value: runtime.toolName });
  }
  if (runtime.progressText && runtime.progressText !== runtime.commandLine && runtime.progressText !== runtime.modelStep) {
    details.push({ label: 'latest', value: runtime.progressText });
  }
  if (runtime.modelStep && runtime.modelStep !== runtime.summary) {
    details.push({ label: 'next', value: runtime.modelStep });
  }
  if (approval?.commandLine) {
    details.push({ label: 'command', value: approval.commandLine });
  } else if (runtime.commandLine) {
    details.push({ label: 'command', value: runtime.commandLine });
  }
  if (approval?.cwd) {
    details.push({ label: 'cwd', value: approval.cwd });
  }
  if (approval?.timeoutMs) {
    details.push({ label: 'timeout', value: `${approval.timeoutMs}ms` });
  }
  if (approval?.dangerous && approval?.dangerReason) {
    details.push({ label: 'warning', value: approval.dangerReason });
  }
  return details;
}

function buildRuntimeSubsteps(thread, runtime) {
  if (Array.isArray(runtime.detailLines) && runtime.detailLines.length) {
    return runtime.detailLines.slice(-4).map((line) => ({
      status: runtime.phase || 'working',
      summary: shortText(line, 84)
    }));
  }

  const activity = thread?.activity || [];
  const recent = activity.slice(-4).reverse();
  const steps = recent
    .map((entry) => {
      const summary = shortText(entry.summary || entry.details || '', 84);
      if (!summary) {
        return null;
      }
      return {
        status: entry.status || entry.kind || 'working',
        summary
      };
    })
    .filter(Boolean);

  if (runtime.approvalRequest?.commandLine && !steps.some((item) => item.summary.includes(runtime.approvalRequest.commandLine))) {
    steps.unshift({
      status: 'pending',
      summary: shortText(runtime.approvalRequest.commandLine, 84)
    });
  }

  return steps.slice(0, 4);
}

function runtimeFrames(runtime) {
  const phaseLabel = String(runtime.phase || 'working').replaceAll('_', ' ');
  const target = shortText(
    runtime.progressText || runtime.modelStep || runtime.commandLine || runtime.approvalRequest?.commandLine || runtime.summary || runtime.toolName || '',
    38
  );
  const startedAtMs = runtime.startedAt ? Date.parse(runtime.startedAt) : Date.now();
  const elapsedSeconds = Math.max(0, (Date.now() - startedAtMs) / 1000);
  const elapsedLabel = elapsedSeconds >= 10 ? `${Math.round(elapsedSeconds)}s` : `${elapsedSeconds.toFixed(1)}s`;

  const patterns = {
    thinking: ['.  ', '.. ', '...'],
    executing: ['>   ', '>>  ', '>>> ', ' >>>'],
    awaiting_approval: ['?  ', '?? ', '???'],
    error: ['x']
  };
  const suffixes = patterns[runtime.phase] || ['.'];
  return suffixes.map((suffix) => `${phaseLabel} ${suffix} ${elapsedLabel}${target ? `  ${target}` : ''}`.trim());
}

function populateRuntimeActions(container, runtime) {
  const approval = runtime.approvalRequest;
  container.innerHTML = '';

  if (approval) {
    const denyButton = createActionButton('Deny', 'runtime-deny-button');
    denyButton.addEventListener('click', () => resolveApproval('once', false));
    container.appendChild(denyButton);

    const allowOnceButton = createActionButton('Allow Once', 'runtime-approve-once-button');
    allowOnceButton.addEventListener('click', () => resolveApproval('once', true));
    container.appendChild(allowOnceButton);

    const allowThreadButton = createActionButton('Auto Allow Thread', 'runtime-approve-thread-button');
    allowThreadButton.disabled = Boolean(approval.dangerous);
    allowThreadButton.addEventListener('click', () => resolveApproval('thread', true));
    container.appendChild(allowThreadButton);

    const allowGlobalButton = createActionButton('Auto Allow Global', 'runtime-approve-global-button', 'primary-button');
    allowGlobalButton.disabled = Boolean(approval.dangerous);
    allowGlobalButton.addEventListener('click', () => resolveApproval('global', true));
    container.appendChild(allowGlobalButton);
    return;
  }

  if (runtime.canCancel) {
    const cancelButton = createActionButton('Cancel', 'runtime-cancel-button');
    cancelButton.addEventListener('click', handleCancelRun);
    container.appendChild(cancelButton);
  }
}

function getVisibleThreadRange() {
  const viewportHeight = ui.threadList.clientHeight || 600;
  const start = Math.max(0, Math.floor(ui.threadList.scrollTop / THREAD_ITEM_HEIGHT) - THREAD_BUFFER);
  const visibleCount = Math.ceil(viewportHeight / THREAD_ITEM_HEIGHT) + THREAD_BUFFER * 2;
  const end = Math.min(state.threads.length, start + visibleCount);
  return { start, end };
}

function ensureActiveThreadVisible() {
  const index = state.threads.findIndex((thread) => thread.id === state.activeThreadId);
  if (index < 0) {
    return;
  }

  const itemTop = index * THREAD_ITEM_HEIGHT;
  const itemBottom = itemTop + THREAD_ITEM_HEIGHT;
  const viewTop = ui.threadList.scrollTop;
  const viewBottom = viewTop + ui.threadList.clientHeight;

  if (itemTop < viewTop) {
    ui.threadList.scrollTop = itemTop;
  } else if (itemBottom > viewBottom) {
    ui.threadList.scrollTop = itemBottom - ui.threadList.clientHeight;
  }
}

async function loadThreads() {
  state.threads = await window.webexCowork.listThreads();
  if (!state.threads.length) {
    await window.webexCowork.createThread();
    state.threads = await window.webexCowork.listThreads();
  }

  if (!state.activeThreadId || !state.threads.some((thread) => thread.id === state.activeThreadId)) {
    state.activeThreadId = state.threads[0].id;
  }

  renderThreadList();
}

async function loadThread(threadId) {
  if (!threadId) {
    return;
  }
  state.activeThreadId = threadId;
  state.activeThread = await window.webexCowork.getThread(threadId);
  renderThreadList();
  renderThread();
  ensureActiveThreadVisible();
}

async function loadAppInfo() {
  state.appInfo = await window.webexCowork.getAppInfo();
  ui.sessionProvider.textContent = state.appInfo.provider;
  ui.sessionDataDir.textContent = state.appInfo.dataDir;
  ui.sessionApiKey.textContent = state.appInfo.hasStoredApiKey
    ? 'saved locally'
    : state.appInfo.hasApiKey
      ? 'available from environment'
      : 'missing';
  syncConnectionInputs();
  ui.firstRunNotice.classList.toggle(
    'hidden',
    state.appInfo.provider !== 'openai' || Boolean(state.appInfo.hasStoredApiKey)
  );
}

function renderThreadList() {
  ui.threadListCanvas.innerHTML = '';
  const { start, end } = getVisibleThreadRange();
  const fragment = document.createDocumentFragment();
  ui.threadListCanvas.style.height = `${Math.max(0, state.threads.length * THREAD_ITEM_HEIGHT)}px`;

  state.threads.slice(start, end).forEach((thread, offset) => {
    const index = start + offset;
    const button = document.createElement('button');
    button.className = `thread-item${thread.id === state.activeThreadId ? ' active' : ''}`;
    button.setAttribute('data-testid', 'thread-item');
    button.style.top = `${index * THREAD_ITEM_HEIGHT}px`;
    button.innerHTML = `
      <div class="thread-item-title">${escapeHtml(thread.title)}</div>
      <div class="thread-item-meta">${escapeHtml(thread.soulName)}</div>
      <div class="thread-item-meta">${escapeHtml(thread.preview || 'No messages yet')}</div>
      <div class="thread-item-meta">${escapeHtml(threadTimeLabel(thread.updatedAt))}</div>
    `;
    button.addEventListener('click', () => loadThread(thread.id));
    fragment.appendChild(button);
  });

  ui.threadListCanvas.appendChild(fragment);
}

function renderMessages() {
  ui.messages.innerHTML = '';
  const messages = state.activeThread?.messages || [];
  const runtime = getRuntime();
  const isAnimatedPhase = isAnimatedRuntimePhase(runtime.phase || 'idle');
  const modelStep = String(runtime.modelStep || '').trim();

  if (!messages.length) {
    const emptyState = document.createElement('div');
    emptyState.className = 'empty-state';
    emptyState.textContent =
      'Start with a small task. Ask it to read a file, inspect a directory, or run one approved command.';
    ui.messages.appendChild(emptyState);
  }

  messages.forEach((message) => {
    const element = document.createElement('article');
    element.className = `message ${message.role}`;
    element.setAttribute('data-testid', 'message');
    if (message.isSteer) {
      element.classList.add('steer-message');
    }
    element.innerHTML = `
      <span class="message-label">${escapeHtml(message.isSteer ? 'steer' : message.role)}</span>
      <div class="message-body">${renderMarkdown(message.content || '')}</div>
    `;
    ui.messages.appendChild(element);
  });

  if ((runtime.phase && runtime.phase !== 'idle') || runtime.summary) {
    const detailEntries = buildRuntimeDetailEntries(runtime);
    const substeps = buildRuntimeSubsteps(state.activeThread, runtime);
    const runtimeCard = document.createElement('article');
    runtimeCard.className = `message assistant runtime-message${isAnimatedPhase ? ' busy' : ''}`;
    runtimeCard.setAttribute('data-testid', 'inline-runtime');
    runtimeCard.innerHTML = `
      <span class="message-label">runtime</span>
      <div class="inline-runtime-live${isAnimatedPhase ? ' busy' : ''}" data-testid="inline-runtime-live"></div>
      <div class="inline-runtime-detail-card${detailEntries.length ? '' : ' hidden'}" data-testid="inline-runtime-detail-card">
        ${detailEntries
          .map(
            (detail) => `
              <div class="inline-runtime-detail-row">
                <span class="inline-runtime-detail-label">${escapeHtml(detail.label)}</span>
                <span class="inline-runtime-detail-value">${escapeHtml(detail.value)}</span>
              </div>
            `
          )
          .join('')}
      </div>
      <div class="inline-runtime-substeps${substeps.length ? '' : ' hidden'}" data-testid="inline-runtime-substeps">
        ${substeps
          .map(
            (step) => `
              <div class="inline-runtime-substep">
                <span class="inline-runtime-substep-status">${escapeHtml(step.status)}</span>
                <span class="inline-runtime-substep-text">${escapeHtml(step.summary)}</span>
              </div>
            `
          )
          .join('')}
      </div>
      <div class="inline-runtime-actions" data-testid="inline-runtime-actions"></div>
    `;

    populateRuntimeActions(runtimeCard.querySelector('[data-testid="inline-runtime-actions"]'), runtime);
    ui.messages.appendChild(runtimeCard);
    if (isAnimatedPhase || runtime.phase === 'awaiting_approval') {
      setLoopingFrames(
        'inline-runtime-live',
        runtimeCard.querySelector('[data-testid="inline-runtime-live"]'),
        () => runtimeFrames(getRuntime())
      );
    } else {
      stopLoopingText('inline-runtime-live');
      runtimeCard.querySelector('[data-testid="inline-runtime-live"]').textContent = shortText(
        runtime.progressText || runtime.summary || modelStep || runtime.phase,
        96
      );
    }
  } else {
    stopLoopingText('inline-runtime-live');
  }

  scrollMessagesToBottom();
}

function renderSoul() {
  const soul = state.activeThread?.soul;
  if (!soul) {
    return;
  }
  ui.soulName.value = soul.name || '';
  ui.soulInstructions.value = soul.instructions || '';
  ui.soulRoots.value = joinLines(soul.allowedRoots);
  ui.soulBlocked.value = joinLines(soul.blockedCommands);
}

function renderComposerMode() {
  if (isThreadBusy()) {
    ui.sendButton.textContent = 'Steer';
    setAnimatedText('composer-mode-line', ui.composerModeLine, '');
    return;
  }

  ui.sendButton.textContent = 'Send';
  setAnimatedText('composer-mode-line', ui.composerModeLine, '');
}

function renderSettings() {
  const settings = state.activeThread?.settings || {
    reasoningEffort: 'medium',
    commandTimeoutMs: 45000
  };

  setSegmentSelection(ui.settingsEffortButtons, settings.reasoningEffort || 'medium');
  setSegmentSelection(ui.settingsTimeoutButtons, timeoutPresetFor(settings.commandTimeoutMs || 45000));
}

function renderRenameControls() {
  const title = state.activeThread?.title || 'New Thread';
  ui.threadTitle.textContent = title;
  ui.renameThreadInput.value = title;
  ui.threadTitle.classList.toggle('hidden', state.editingTitle);
  ui.renameThreadInput.classList.toggle('hidden', !state.editingTitle);
  ui.renameThreadButton.classList.toggle('hidden', state.editingTitle);
  ui.renameThreadSaveButton.classList.toggle('hidden', !state.editingTitle);
  ui.renameThreadCancelButton.classList.toggle('hidden', !state.editingTitle);
}

function renderThreadState() {
  const runtime = getRuntime();
  const phase = runtime.phase && runtime.phase !== 'idle' ? runtime.phase : state.activeThread?.status || 'idle';
  const summary =
    runtime.summary ||
    runtime.modelStep ||
    state.activeThread?.lastError ||
    (phase === 'error' ? 'Something went wrong.' : 'Ready for the next step.');

  ui.threadStatePill.textContent = phase.replaceAll('_', ' ');
  ui.threadStatePill.classList.toggle('busy', isAnimatedRuntimePhase(phase));
  ui.threadStatePill.classList.toggle('error', phase === 'error');
  setAnimatedText('thread-state-summary', ui.threadStateSummary, summary);
}

function renderActivity() {
  ui.activityList.innerHTML = '';
  const activity = [...(state.activeThread?.activity || [])].reverse();

  if (!activity.length) {
    const item = document.createElement('div');
    item.className = 'activity-item';
    item.textContent = 'No tool activity yet.';
    ui.activityList.appendChild(item);
    return;
  }

  activity.forEach((entry) => {
    const element = document.createElement('div');
    element.className = `activity-item ${entry.status === 'failed' ? 'failed' : ''}`;
    element.setAttribute('data-testid', 'activity-item');
    element.innerHTML = `
      <div class="activity-meta">${escapeHtml(entry.toolName || entry.kind || 'activity')} - ${escapeHtml(
      entry.summary || ''
    )}</div>
      <pre>${escapeHtml(entry.details || '')}</pre>
    `;
    ui.activityList.appendChild(element);
  });
}

function createActionButton(label, recipient, className = 'secondary-button') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  button.setAttribute('data-testid', recipient);
  return button;
}

function renderStatus() {
  ui.sendButton.disabled = state.sending || !state.activeThreadId || state.setupRequired;
}

function resetForSignedOut(appInfo = null) {
  state.threads = [];
  state.activeThreadId = null;
  state.activeThread = null;
  state.editingTitle = false;
  state.initialDataLoaded = false;
  if (appInfo) {
    state.appInfo = appInfo;
  }
  ui.composerInput.value = '';
  autoResizeTextarea(ui.composerInput, 52, 168);
  closeHeaderMenu();
  closeSettingsModal();
  stopAnimatedText('thread-state-summary');
  stopAnimatedText('composer-mode-line');
  stopLoopingText('inline-runtime-live');
  renderThreadList();
  renderThread();
  renderStatus();
}

function renderThread() {
  renderMessages();
  renderSoul();
  renderComposerMode();
  renderSettings();
  renderRenameControls();
  renderThreadState();
  renderActivity();
  renderStatus();
}

async function handleSend(event) {
  event.preventDefault();
  if (!state.activeThreadId || state.sending || state.setupRequired) {
    return;
  }

  const text = ui.composerInput.value.trim();
  if (!text) {
    return;
  }

  state.sending = true;
  renderStatus();
  ui.composerInput.value = '';
  autoResizeTextarea(ui.composerInput, 52, 168);
  const request = window.webexCowork.sendMessage(state.activeThreadId, text);
  state.sending = false;
  renderStatus();
  try {
    await request;
  } finally {
    await loadThreads();
    await loadThread(state.activeThreadId);
  }
}

async function saveThreadRunSettings() {
  if (!state.activeThreadId) {
    return;
  }

  await window.webexCowork.updateSettings(state.activeThreadId, {
    reasoningEffort: activeSegmentValue(ui.settingsEffortButtons, 'medium'),
    commandTimeoutMs: activeSegmentValue(ui.settingsTimeoutButtons, String(TIMEOUT_PRESETS[1].value))
  });
  await loadThreads();
  await loadThread(state.activeThreadId);
}

async function handleSaveSettings() {
  await window.webexCowork.updateAppSettings({
    apiKey: ui.appApiKey.value,
    proxyUrl: ui.appProxyUrl.value,
    model: ui.appModel.value
  });
  if (state.activeThreadId) {
    await window.webexCowork.updateSoul(state.activeThreadId, {
      name: ui.soulName.value,
      instructions: ui.soulInstructions.value,
      allowedRoots: ui.soulRoots.value,
      blockedCommands: ui.soulBlocked.value
    });
  }
  await loadAppInfo();
  await loadThreads();
  await loadThread(state.activeThreadId);
  closeSettingsModal();
  if (needsApiSetup()) {
    setSetupRequired(true);
  } else {
    setSetupRequired(false);
  }
  renderStatus();
}

async function handleSignOut() {
  const appInfo = await window.webexCowork.signOut();
  resetForSignedOut(appInfo);
  syncConnectionInputs();
  setSetupRequired(needsApiSetup());
}

async function handleQuitApp() {
  await window.webexCowork.quitApp();
}

async function handleSetupContinue() {
  ui.setupStatus.textContent = '';
  const apiKey = ui.setupApiKey.value.trim();
  if (!apiKey) {
    ui.setupStatus.textContent = 'An OpenAI API key is required before you continue.';
    return;
  }

  ui.setupContinueButton.disabled = true;
  try {
    await window.webexCowork.updateAppSettings({
      apiKey,
      proxyUrl: ui.setupProxyUrl.value,
      model: ui.setupModel.value
    });
    await loadAppInfo();
    if (needsApiSetup()) {
      setSetupRequired(true);
      ui.setupStatus.textContent = 'The API key was not saved. Please try again.';
      return;
    }

    setSetupRequired(false);
    closeSettingsModal();
    if (!state.initialDataLoaded) {
      await continueInitialLoad();
    } else {
      renderStatus();
    }
  } finally {
    ui.setupContinueButton.disabled = false;
  }
}

async function resolveApproval(scope, approved) {
  await window.webexCowork.resolveApproval({ approved, scope });
}

async function handleCancelRun() {
  if (!state.activeThreadId || !isThreadBusy()) {
    return;
  }
  await window.webexCowork.cancelRun(state.activeThreadId);
}

async function handleRenameSave() {
  if (!state.activeThreadId) {
    return;
  }

  await window.webexCowork.renameThread(state.activeThreadId, ui.renameThreadInput.value);
  state.editingTitle = false;
  await loadThreads();
  await loadThread(state.activeThreadId);
}

function handleRenameStart() {
  if (!state.activeThreadId) {
    return;
  }
  state.editingTitle = true;
  renderRenameControls();
  ui.renameThreadInput.focus();
  ui.renameThreadInput.select();
}

function handleRenameCancel() {
  state.editingTitle = false;
  renderRenameControls();
}

function insertAtCursor(textToInsert) {
  const { selectionStart, selectionEnd, value } = ui.composerInput;
  const nextValue =
    value.slice(0, selectionStart) + textToInsert + value.slice(selectionEnd, value.length);

  ui.composerInput.value = nextValue;
  const cursor = selectionStart + textToInsert.length;
  ui.composerInput.setSelectionRange(cursor, cursor);
  autoResizeTextarea(ui.composerInput, 52, 168);
}

function handleComposerKeyDown(event) {
  if (event.key === 'Enter' && event.shiftKey) {
    event.preventDefault();
    insertAtCursor('\n');
    return;
  }

  if (
    event.key === 'Enter' &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey &&
    !event.metaKey
  ) {
    event.preventDefault();
    ui.composerForm.requestSubmit();
  }
}

async function handleGlobalKeyDown(event) {
  if (event.key === 'Escape') {
    if (state.headerMenuOpen) {
      event.preventDefault();
      closeHeaderMenu();
      return;
    }

    if (isSettingsModalOpen()) {
      event.preventDefault();
      closeSettingsModal();
      return;
    }

    if (state.editingTitle) {
      event.preventDefault();
      handleRenameCancel();
      return;
    }

    const runtime = getRuntime();
    if (runtime.canCancel && isThreadBusy()) {
      event.preventDefault();
      await handleCancelRun();
    }
  }
}

function handleDocumentClick(event) {
  if (
    state.headerMenuOpen &&
    !ui.headerMenu.contains(event.target) &&
    !ui.headerMenuButton.contains(event.target)
  ) {
    closeHeaderMenu();
  }
}

async function continueInitialLoad() {
  setBootState('Loading threads...');
  await loadThreads();
  setBootState('Opening the latest thread...');
  await loadThread(state.activeThreadId);
  state.initialDataLoaded = true;
}

async function bootstrap() {
  setBootState('Loading connection settings...');
  await loadAppInfo();

  if (needsApiSetup()) {
    setSetupRequired(true);
    finishBootState();
  } else {
    setSetupRequired(false);
    await continueInitialLoad();
    finishBootState();
  }

  window.webexCowork.onEvent(async (event) => {
    if (event.type === 'threads-changed') {
      if (state.initialDataLoaded) {
        await loadThreads();
      }
      return;
    }

    if (event.type === 'thread-changed' && event.threadId === state.activeThreadId) {
      if (state.initialDataLoaded) {
        await loadThreads();
        await loadThread(state.activeThreadId);
      }
      return;
    }

    if (event.type === 'approval-request' || event.type === 'approval-cleared') {
      if (state.initialDataLoaded) {
        await loadThread(state.activeThreadId);
      }
      return;
    }

    if (event.type === 'app-settings-changed') {
      await loadAppInfo();
      setSetupRequired(needsApiSetup());
      renderStatus();
      syncConnectionInputs();
      return;
    }

    if (event.type === 'app-signed-out') {
      await loadAppInfo();
      resetForSignedOut(state.appInfo);
      syncConnectionInputs();
      setSetupRequired(needsApiSetup());
      return;
    }
  });
}

ui.newThreadButton.addEventListener('click', async () => {
  const thread = await window.webexCowork.createThread();
  await loadThreads();
  await loadThread(thread.id);
});

ui.threadList.addEventListener('scroll', () => {
  renderThreadList();
});
ui.composerForm.addEventListener('submit', handleSend);
ui.composerInput.addEventListener('keydown', handleComposerKeyDown);
ui.composerInput.addEventListener('input', () => autoResizeTextarea(ui.composerInput, 52, 168));
ui.settingsEffortButtons.forEach((button) => {
  button.addEventListener('click', async () => {
    setSegmentSelection(ui.settingsEffortButtons, button.dataset.value);
    await saveThreadRunSettings();
  });
});
ui.settingsTimeoutButtons.forEach((button) => {
  button.addEventListener('click', async () => {
    setSegmentSelection(ui.settingsTimeoutButtons, button.dataset.value);
    await saveThreadRunSettings();
  });
});
ui.headerMenuButton.addEventListener('click', () => {
  toggleHeaderMenu();
});
ui.openSettingsModalButton.addEventListener('click', openSettingsModal);
ui.signOutButton.addEventListener('click', handleSignOut);
ui.quitButton.addEventListener('click', handleQuitApp);
ui.closeSettingsModalButton.addEventListener('click', closeSettingsModal);
ui.settingsModalBackdrop.addEventListener('click', (event) => {
  if (event.target === ui.settingsModalBackdrop) {
    closeSettingsModal();
  }
});
ui.setupContinueButton.addEventListener('click', handleSetupContinue);
ui.setupApiKey.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    handleSetupContinue();
  }
});
ui.saveSettingsButton.addEventListener('click', handleSaveSettings);
ui.renameThreadButton.addEventListener('click', handleRenameStart);
ui.renameThreadSaveButton.addEventListener('click', handleRenameSave);
ui.renameThreadCancelButton.addEventListener('click', handleRenameCancel);
ui.renameThreadInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    handleRenameSave();
  }
});
document.addEventListener('keydown', handleGlobalKeyDown);
document.addEventListener('click', handleDocumentClick);

bootstrap().catch((error) => {
  failBootState('Unable to finish startup. Try reopening Webex Cowork.');
  console.error(error);
});

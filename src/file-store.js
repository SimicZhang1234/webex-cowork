const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isoNow, sanitizeMultilineList, toSafeTitle, truncate } = require('./utils');

function ensureDir(targetPath) {
  fs.mkdirSync(targetPath, { recursive: true });
}

function removeIfExists(targetPath) {
  if (fs.existsSync(targetPath)) {
    fs.rmSync(targetPath, { recursive: true, force: true });
  }
}

function readJson(filePath, fallbackValue) {
  if (!fs.existsSync(filePath)) {
    return fallbackValue;
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf8');
}

function createDefaultAppSettings() {
  return {
    apiKey: '',
    proxyUrl: '',
    model: 'gpt-5.4'
  };
}

function createDefaultThreadSettings() {
  return {
    reasoningEffort: 'medium',
    commandTimeoutMs: 45000
  };
}

function createDefaultSoul(defaultAllowedRoot) {
  return {
    name: 'Safe Analyst',
    instructions:
      'Prefer read_file for inspection, keep answers concise, and explain briefly before major actions.',
    allowedRoots: [defaultAllowedRoot],
    blockedCommands: [
      'rm ',
      'del ',
      'rmdir',
      'Remove-Item',
      'Move-Item',
      'git push',
      'shutdown',
      'Restart-Computer'
    ]
  };
}

function createEmptyThread(defaultAllowedRoot) {
  const now = isoNow();
  return {
    id: crypto.randomUUID(),
    title: 'New Thread',
    createdAt: now,
    updatedAt: now,
    status: 'idle',
    lastError: '',
    lastResponseId: null,
    soul: createDefaultSoul(defaultAllowedRoot),
    steer: '',
    steerMessageId: null,
    settings: createDefaultThreadSettings(),
    runtime: {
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
    },
    messages: [],
    activity: [],
    autoApproveRules: []
  };
}

class FileStore {
  constructor({ dataDir, defaultAllowedRoot }) {
    this.dataDir = dataDir;
    this.defaultAllowedRoot = defaultAllowedRoot;
    this.threadsDir = path.join(dataDir, 'threads');
    this.globalRulesPath = path.join(dataDir, 'policies.json');
    this.appSettingsPath = path.join(dataDir, 'settings.json');

    ensureDir(this.dataDir);
    ensureDir(this.threadsDir);

    if (!fs.existsSync(this.globalRulesPath)) {
      writeJson(this.globalRulesPath, []);
    }

    if (!fs.existsSync(this.appSettingsPath)) {
      writeJson(this.appSettingsPath, createDefaultAppSettings());
    }
  }

  listThreadSummaries() {
    const threads = this.listThreads();
    return threads.map((thread) => ({
      id: thread.id,
      title: thread.title,
      updatedAt: thread.updatedAt,
      status: thread.status,
      soulName: thread.soul?.name || 'Soul',
      preview: truncate(
        [...thread.messages]
          .reverse()
          .find((message) => message.role === 'assistant' || message.role === 'user')?.content || '',
        90
      )
    }));
  }

  listThreads() {
    const threadFiles = fs
      .readdirSync(this.threadsDir)
      .filter((entry) => entry.endsWith('.json'))
      .map((entry) => this.getThread(path.basename(entry, '.json')))
      .filter(Boolean);

    threadFiles.sort((left, right) => {
      if (left.updatedAt === right.updatedAt) {
        return left.createdAt < right.createdAt ? 1 : -1;
      }
      return left.updatedAt < right.updatedAt ? 1 : -1;
    });

    return threadFiles;
  }

  createThread() {
    const thread = createEmptyThread(this.defaultAllowedRoot);
    this.saveThread(thread);
    return thread;
  }

  getThread(threadId) {
    const filePath = path.join(this.threadsDir, `${threadId}.json`);
    if (!fs.existsSync(filePath)) {
      return null;
    }
    const thread = readJson(filePath, null);
    if (!thread) {
      return null;
    }

    if (!thread.settings) {
      thread.settings = createDefaultThreadSettings();
    }

    if (typeof thread.steer !== 'string') {
      thread.steer = '';
    }

    if (typeof thread.steerMessageId !== 'string') {
      thread.steerMessageId = null;
    }

    if (!thread.runtime) {
      thread.runtime = {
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
    } else if (typeof thread.runtime.modelStep !== 'string') {
      thread.runtime.modelStep = '';
    }

    if (typeof thread.runtime.progressText !== 'string') {
      thread.runtime.progressText = '';
    }

    if (!Array.isArray(thread.runtime.detailLines)) {
      thread.runtime.detailLines = [];
    }

    if (typeof thread.runtime.startedAt !== 'string') {
      thread.runtime.startedAt = null;
    }

    return thread;
  }

  saveThread(thread) {
    const filePath = path.join(this.threadsDir, `${thread.id}.json`);
    ensureDir(path.dirname(filePath));
    writeJson(filePath, thread);
    return thread;
  }

  mutateThread(threadId, mutator) {
    const thread = this.getThread(threadId);
    if (!thread) {
      throw new Error(`Thread not found: ${threadId}`);
    }

    const updatedThread = mutator(thread) || thread;
    updatedThread.updatedAt = isoNow();
    this.saveThread(updatedThread);
    return updatedThread;
  }

  appendMessage(threadId, message) {
    return this.mutateThread(threadId, (thread) => {
      thread.messages.push({
        id: crypto.randomUUID(),
        createdAt: isoNow(),
        ...message
      });

      if (thread.title === 'New Thread' && message.role === 'user') {
        thread.title = toSafeTitle(message.content);
      }

      return thread;
    });
  }

  appendActivity(threadId, activity) {
    return this.mutateThread(threadId, (thread) => {
      thread.activity.push({
        id: crypto.randomUUID(),
        createdAt: isoNow(),
        ...activity
      });
      return thread;
    });
  }

  setThreadStatus(threadId, status, lastError = '') {
    return this.mutateThread(threadId, (thread) => {
      thread.status = status;
      thread.lastError = lastError;
      return thread;
    });
  }

  setLastResponseId(threadId, lastResponseId) {
    return this.mutateThread(threadId, (thread) => {
      thread.lastResponseId = lastResponseId;
      return thread;
    });
  }

  updateThreadSettings(threadId, settings) {
    return this.mutateThread(threadId, (thread) => {
      const reasoningEffort = ['low', 'medium', 'high'].includes(settings.reasoningEffort)
        ? settings.reasoningEffort
        : thread.settings?.reasoningEffort || 'medium';
      const timeoutValue = Number(settings.commandTimeoutMs);
      const commandTimeoutMs = Number.isFinite(timeoutValue)
        ? Math.max(5000, Math.min(timeoutValue, 300000))
        : thread.settings?.commandTimeoutMs || 45000;

      thread.settings = {
        reasoningEffort,
        commandTimeoutMs
      };
      return thread;
    });
  }

  setThreadRuntime(threadId, runtime) {
    return this.mutateThread(threadId, (thread) => {
      const previousRuntime = thread.runtime || {};
      const nextPhase = runtime.phase || 'idle';
      const phaseChanged = previousRuntime.phase !== nextPhase;
      thread.runtime = {
        phase: nextPhase,
        summary: runtime.summary || '',
        modelStep:
          typeof runtime.modelStep === 'string'
            ? runtime.modelStep
            : String(previousRuntime.modelStep || ''),
        toolName: runtime.toolName || '',
        commandLine: runtime.commandLine || '',
        progressText:
          typeof runtime.progressText === 'string'
            ? runtime.progressText
            : phaseChanged
              ? ''
              : String(previousRuntime.progressText || ''),
        detailLines: Array.isArray(runtime.detailLines)
          ? runtime.detailLines.map((line) => String(line)).slice(-6)
          : phaseChanged
            ? []
            : Array.isArray(previousRuntime.detailLines)
              ? previousRuntime.detailLines
              : [],
        startedAt:
          typeof runtime.startedAt === 'string'
            ? runtime.startedAt
            : nextPhase === 'idle'
              ? null
              : phaseChanged
                ? isoNow()
                : previousRuntime.startedAt || isoNow(),
        canCancel: Boolean(runtime.canCancel),
        approvalRequest: runtime.approvalRequest || null
      };
      return thread;
    });
  }

  updateThreadSoul(threadId, soul) {
    return this.mutateThread(threadId, (thread) => {
      const allowedRoots = sanitizeMultilineList(soul.allowedRoots);
      thread.soul = {
        name: String(soul.name || '').trim() || 'Safe Analyst',
        instructions: String(soul.instructions || '').trim(),
        allowedRoots: allowedRoots.length ? allowedRoots : [this.defaultAllowedRoot],
        blockedCommands: sanitizeMultilineList(soul.blockedCommands)
      };
      return thread;
    });
  }

  updateThreadSteer(threadId, steer, steerMessageId = null) {
    return this.mutateThread(threadId, (thread) => {
      thread.steer = String(steer || '').trim();
      thread.steerMessageId = thread.steer ? String(steerMessageId || '').trim() || null : null;
      return thread;
    });
  }

  renameThread(threadId, title) {
    return this.mutateThread(threadId, (thread) => {
      thread.title = toSafeTitle(title);
      return thread;
    });
  }

  addThreadAutoApproveRule(threadId, rule) {
    return this.mutateThread(threadId, (thread) => {
      thread.autoApproveRules.push({
        id: crypto.randomUUID(),
        createdAt: isoNow(),
        ...rule
      });
      return thread;
    });
  }

  getGlobalRules() {
    return readJson(this.globalRulesPath, []);
  }

  addGlobalRule(rule) {
    const rules = this.getGlobalRules();
    rules.push({
      id: crypto.randomUUID(),
      createdAt: isoNow(),
      ...rule
    });
    writeJson(this.globalRulesPath, rules);
    return rules;
  }

  getAppSettings() {
    const settings = readJson(this.appSettingsPath, createDefaultAppSettings());
    return {
      apiKey: String(settings.apiKey || ''),
      proxyUrl: String(settings.proxyUrl || ''),
      model: String(settings.model || 'gpt-5.4') || 'gpt-5.4'
    };
  }

  updateAppSettings(settings) {
    const current = this.getAppSettings();
    const nextSettings = {
      apiKey: typeof settings.apiKey === 'string' ? settings.apiKey.trim() : current.apiKey,
      proxyUrl: typeof settings.proxyUrl === 'string' ? settings.proxyUrl.trim() : current.proxyUrl,
      model: typeof settings.model === 'string' && settings.model.trim() ? settings.model.trim() : current.model
    };

    writeJson(this.appSettingsPath, nextSettings);
    return nextSettings;
  }

  resetLocalState() {
    removeIfExists(this.threadsDir);
    removeIfExists(path.join(this.dataDir, 'browser-profile'));
    writeJson(this.globalRulesPath, []);
    writeJson(this.appSettingsPath, createDefaultAppSettings());
    ensureDir(this.threadsDir);
  }
}

module.exports = {
  FileStore
};

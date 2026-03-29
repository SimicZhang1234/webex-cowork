const { TOOL_DEFINITIONS, runToolCall } = require('./tool-runner');
const { OpenAIProvider } = require('./providers/openai-provider');
const { ErrorProvider } = require('./providers/error-provider');
const { FakeProvider } = require('./providers/fake-provider');
const { buildDefaultSkillInstructions } = require('./skill-catalog');
const { createNullLogger } = require('./logger');
const { detectLocalProxyUrl } = require('./proxy-utils');
const { truncate } = require('./utils');

class RunCancelledError extends Error {
  constructor(message = 'Execution cancelled.') {
    super(message);
    this.name = 'RunCancelledError';
  }
}

function buildInstructions(thread) {
  const soul = thread.soul || {};
  const allowedRoots = (soul.allowedRoots || []).map((item) => `- ${item}`).join('\n') || '- none';
  const blockedCommands = (soul.blockedCommands || []).map((item) => `- ${item}`).join('\n') || '- none';
  const skillInstructions = buildDefaultSkillInstructions();

  return [
    'You are Webex Cowork, a local AI agent inside an Electron desktop app.',
    'You have a local toolchain for coding, debugging, git workflows, browser operation, and file editing.',
    'Prefer list_files/search_files/read_file before broad shell usage when file tools are enough.',
    'Use write_file or apply_patch for code changes instead of rewriting via exec_command.',
    'Use exec_command for git, gh, logs, tests, build commands, directory inspection, or opening local apps and folders.',
    'Use browser_open, browser_snapshot, browser_click, browser_type, browser_wait_for, browser_press, and browser_eval for websites and dashboards.',
    'For dashboard work, navigate first, snapshot the page, then interact in small safe steps and verify the result.',
    'For debugging, inspect logs, search the codebase, reproduce with commands, patch the code, and verify with focused tests.',
    'For git and PR work, use git and gh through exec_command when available.',
    'Before any tool call, include one short visible progress line describing the next action. This should be a brief status update, not hidden reasoning.',
    'Never propose or run destructive commands.',
    'If a tool is denied or fails, explain briefly and stop unless another safe tool can continue the task.',
    'Keep answers practical and concise.',
    'To open a Windows folder in File Explorer, use exec_command with command `explorer.exe` and the folder path as the first arg.',
    '',
    'Default skill set:',
    skillInstructions,
    '',
    `Current soul: ${soul.name || 'Safe Analyst'}`,
    soul.instructions || '',
    '',
    'Allowed roots:',
    allowedRoots,
    '',
    'Blocked command fragments:',
    blockedCommands
  ]
    .filter(Boolean)
    .join('\n');
}

function isAbortLikeError(error) {
  return ['AbortError', 'APIUserAbortError'].includes(error?.name);
}

function progressSummary(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean ? truncate(clean, 140) : '';
}

function formatProviderError(error) {
  const message = String(error?.message || 'Unknown provider error');
  const lowerMessage = message.toLowerCase();

  if (error?.status === 401 || lowerMessage.includes('incorrect api key') || lowerMessage.includes('invalid api key')) {
    return 'OpenAI request failed because the API key is missing or invalid. Update the saved API key in Connection settings and try again.';
  }

  if (error?.status === 429 || lowerMessage.includes('rate limit') || lowerMessage.includes('quota')) {
    return 'OpenAI request failed because the rate limit or quota was exceeded. Wait a moment and try again.';
  }

  if (
    ['APIConnectionTimeoutError', 'APIConnectionError'].includes(error?.name) ||
    ['ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED', 'ENETUNREACH', 'ETIMEDOUT'].includes(error?.code) ||
    lowerMessage.includes('network') ||
    lowerMessage.includes('timed out') ||
    lowerMessage.includes('proxy')
  ) {
    return 'OpenAI request failed because the network or proxy is unavailable. Check Connection settings or WEBEX_COWORK_PROXY_URL and try again.';
  }

  if (Number(error?.status) >= 500) {
    return 'OpenAI request failed because the service is temporarily unavailable. Try again in a moment.';
  }

  return `OpenAI request failed: ${message}`;
}

class AgentService {
  constructor({ store, projectRoot, requestApproval, cancelPendingApproval, notify, logger }) {
    this.store = store;
    this.projectRoot = projectRoot;
    this.requestApproval = requestApproval;
    this.cancelPendingApproval = cancelPendingApproval;
    this.notify = notify;
    this.activeRuns = new Map();
    this.provider = null;
    this.logger = logger || createNullLogger();
  }

  async createProvider() {
    const providerName = (process.env.WEBEX_COWORK_PROVIDER || 'openai').toLowerCase();
    const appSettings = this.store.getAppSettings();
    if (providerName === 'fake') {
      this.logger.info('Creating model provider.', {
        provider: providerName
      });
      return new FakeProvider({ projectRoot: this.projectRoot });
    }
    if (providerName === 'broken') {
      this.logger.info('Creating model provider.', {
        provider: providerName
      });
      return new ErrorProvider();
    }

    const apiKey = appSettings.apiKey || process.env.OPENAI_API_KEY || process.env.WEBEX_COWORK_OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error('OPENAI_API_KEY is missing. Set it or use WEBEX_COWORK_PROVIDER=fake.');
    }

    const explicitProxyUrl =
      appSettings.proxyUrl ||
      process.env.WEBEX_COWORK_PROXY_URL ||
      process.env.HTTPS_PROXY ||
      process.env.HTTP_PROXY ||
      process.env.https_proxy ||
      process.env.http_proxy ||
      '';
    const detectedProxyUrl = explicitProxyUrl ? '' : await detectLocalProxyUrl();
    const effectiveProxyUrl = explicitProxyUrl || detectedProxyUrl;

    this.logger.info('Creating model provider.', {
      provider: providerName,
      model: appSettings.model || process.env.WEBEX_COWORK_MODEL || 'gpt-5.4',
      hasProxyUrl: Boolean(effectiveProxyUrl),
      proxySource: explicitProxyUrl ? 'configured' : detectedProxyUrl ? 'auto-detected-local' : 'none',
      hasStoredApiKey: Boolean(appSettings.apiKey)
    });

    return new OpenAIProvider({
      apiKey,
      baseURL: process.env.WEBEX_COWORK_BASE_URL,
      model: appSettings.model || process.env.WEBEX_COWORK_MODEL || 'gpt-5.4',
      proxyUrl: effectiveProxyUrl
    });
  }

  invalidateProvider() {
    this.logger.info('Invalidating the current model provider.');
    this.provider = null;
  }

  setRuntime(threadId, runtime) {
    this.store.setThreadRuntime(threadId, runtime);
    this.notify({ type: 'thread-changed', threadId });
  }

  clearRuntime(threadId) {
    this.setRuntime(threadId, {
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
    });
  }

  createRunState(threadId) {
    let resolveFinished = () => {};
    const runState = {
      threadId,
      cancelled: false,
      cancelReason: 'Execution cancelled.',
      currentAbortController: null,
      cancelables: new Set(),
      pendingSteerMessages: [],
      restartRequested: false,
      finished: new Promise((resolve) => {
        resolveFinished = resolve;
      }),
      resolveFinished
    };

    runState.registerCancelable = (fn) => {
      runState.cancelables.add(fn);
      return () => runState.cancelables.delete(fn);
    };

    runState.cancel = (reason = 'Execution cancelled.') => {
      if (runState.cancelled) {
        return;
      }

      runState.cancelled = true;
      runState.cancelReason = reason;

      if (runState.currentAbortController) {
        runState.currentAbortController.abort();
      }

      for (const cancelFn of [...runState.cancelables]) {
        try {
          cancelFn();
        } catch (_error) {
          // Ignore cancellation cleanup failures.
        }
      }

      if (this.cancelPendingApproval) {
        this.cancelPendingApproval(threadId);
      }
    };

    return runState;
  }

  throwIfCancelled(runState) {
    if (runState.cancelled) {
      throw new RunCancelledError(runState.cancelReason);
    }
  }

  cancelRun(threadId) {
    const runState = this.activeRuns.get(threadId);
    if (!runState) {
      this.logger.warn('Cancel requested for a thread without an active run.', {
        threadId
      });
      return { ok: false, message: 'No active run for this thread.' };
    }

    this.logger.warn('Cancelling the active run.', {
      threadId
    });
    runState.cancel();
    return { ok: true };
  }

  async cancelAllRuns(reason = 'Execution cancelled.') {
    const runningStates = [...this.activeRuns.values()];
    if (!runningStates.length) {
      return { ok: true };
    }

    this.logger.warn('Cancelling all active runs.', {
      count: runningStates.length,
      reason
    });
    for (const runState of this.activeRuns.values()) {
      runState.cancel(reason);
    }
    await Promise.allSettled(runningStates.map((runState) => runState.finished));
    return { ok: true };
  }

  consumePendingSteers(runState) {
    if (!runState.pendingSteerMessages.length) {
      return [];
    }

    const messages = [...runState.pendingSteerMessages];
    runState.pendingSteerMessages = [];
    runState.restartRequested = false;
    return messages;
  }

  async steerActiveRun(threadId, text) {
    const runState = this.activeRuns.get(threadId);
    if (!runState) {
      return { ok: false, error: 'This thread is not currently running.' };
    }

    const steerText = text.trim();
    this.logger.info('Applying steer to an active run.', {
      threadId,
      preview: progressSummary(steerText)
    });
    this.store.appendMessage(threadId, {
      role: 'user',
      content: steerText,
      isSteer: true
    });
    this.store.appendActivity(threadId, {
      kind: 'steer',
      status: 'completed',
      toolName: 'assistant',
      summary: 'Steer received',
      details: steerText
    });

    runState.pendingSteerMessages.push({
      role: 'user',
      content: steerText
    });

    const thread = this.store.getThread(threadId);
    const runtime = thread?.runtime || {};
    const canInterrupt = Boolean(runState.currentAbortController);

    this.setRuntime(threadId, {
      phase: runtime.phase || 'running',
      summary: canInterrupt ? 'Steer received. Adjusting the current run...' : 'Steer queued for the next model step.',
      modelStep: steerText,
      toolName: runtime.toolName || 'assistant',
      commandLine: runtime.commandLine || '',
      progressText: steerText,
      detailLines: ['steer', steerText],
      canCancel: true,
      approvalRequest: runtime.approvalRequest || null
    });
    this.notify({ type: 'thread-changed', threadId });

    if (canInterrupt) {
      runState.restartRequested = true;
      runState.currentAbortController.abort();
    }

    return { ok: true, steered: true };
  }

  async runTurn(threadId, text) {
    if (!text || !text.trim()) {
      return { ok: false, error: 'Message is empty.' };
    }

    if (this.activeRuns.has(threadId)) {
      return this.steerActiveRun(threadId, text);
    }

    const runState = this.createRunState(threadId);
    this.activeRuns.set(threadId, runState);
    this.logger.info('Starting a new run.', {
      threadId,
      preview: progressSummary(text)
    });

    try {
      if (!this.provider) {
        this.provider = await this.createProvider();
      }

      let thread = this.store.getThread(threadId);
      if (!thread) {
        throw new Error(`Thread not found: ${threadId}`);
      }

      this.store.appendMessage(threadId, { role: 'user', content: text.trim() });
      this.store.setThreadStatus(threadId, 'running');
      this.setRuntime(threadId, {
        phase: 'thinking',
        summary: 'Thinking...',
        modelStep: '',
        toolName: '',
        commandLine: '',
        progressText: '',
        detailLines: [],
        canCancel: true,
        approvalRequest: null
      });

      let previousResponseId = thread.lastResponseId || null;
      let pendingInput = [{ role: 'user', content: text.trim() }];
      let finalText = '';

      for (let turn = 0; turn < 6; turn += 1) {
        thread = this.store.getThread(threadId);
        this.throwIfCancelled(runState);
        const steerMessages = this.consumePendingSteers(runState);
        if (steerMessages.length) {
          pendingInput = [...pendingInput, ...steerMessages];
        }

        this.setRuntime(threadId, {
          phase: 'thinking',
          summary: steerMessages.length ? 'Applying your steer...' : 'Thinking...',
          modelStep: steerMessages.length ? progressSummary(steerMessages[steerMessages.length - 1].content) : '',
          toolName: '',
          commandLine: '',
          progressText: '',
          detailLines: steerMessages.length ? ['steer queued', progressSummary(steerMessages[steerMessages.length - 1].content)] : [],
          canCancel: true,
          approvalRequest: null
        });

        const controller = new AbortController();
        runState.currentAbortController = controller;

        let response;
        try {
          this.logger.debug('Requesting a model response.', {
            threadId,
            turn: turn + 1,
            previousResponseId,
            inputCount: pendingInput.length,
            reasoningEffort: thread.settings?.reasoningEffort || 'medium'
          });
          response = await this.provider.createResponse({
            instructions: buildInstructions(thread),
            previousResponseId,
            input: pendingInput,
            tools: TOOL_DEFINITIONS,
            signal: controller.signal,
            reasoningEffort: thread.settings?.reasoningEffort || 'medium'
          });
        } catch (error) {
          if (runState.cancelled) {
            throw new RunCancelledError(runState.cancelReason);
          }
          if (runState.restartRequested && isAbortLikeError(error)) {
            turn -= 1;
            continue;
          }
          if (isAbortLikeError(error)) {
            throw new RunCancelledError(runState.cancelReason);
          }
          throw error;
        } finally {
          if (runState.currentAbortController === controller) {
            runState.currentAbortController = null;
          }
        }

        previousResponseId = response.id;
        this.store.setLastResponseId(threadId, response.id);
        this.logger.info('Model response received.', {
          threadId,
          responseId: response.id,
          toolCalls: response.toolCalls.length,
          preview: progressSummary(response.text)
        });

        if (!response.toolCalls.length) {
          finalText = response.text || 'No response text returned.';
          break;
        }

        const preToolText = progressSummary(response.text);
        if (preToolText) {
          this.store.appendActivity(threadId, {
            kind: 'model-step',
            status: 'completed',
            toolName: 'assistant',
            summary: preToolText,
            details: preToolText
          });
          this.setRuntime(threadId, {
            phase: 'thinking',
            summary: preToolText,
            modelStep: preToolText,
            toolName: 'assistant',
            commandLine: '',
            progressText: preToolText,
            detailLines: ['assistant update', preToolText],
            canCancel: true,
            approvalRequest: null
          });
        }

        pendingInput = [];

        for (const toolCall of response.toolCalls) {
          this.throwIfCancelled(runState);
          this.logger.info('Dispatching tool call.', {
            threadId,
            toolName: toolCall.name,
            callId: toolCall.callId
          });

          this.store.appendActivity(threadId, {
            kind: 'tool-call',
            status: 'requested',
            toolName: toolCall.name,
            summary: `${toolCall.name} requested`,
            details: JSON.stringify(toolCall.arguments, null, 2)
          });
          this.notify({ type: 'thread-changed', threadId });

          const latestThread = this.store.getThread(threadId);
          const toolResult = await runToolCall(toolCall, latestThread, {
            projectRoot: this.projectRoot,
            requestApproval: this.requestApproval,
            store: this.store,
            isCancelled: () => runState.cancelled,
            registerCancelable: runState.registerCancelable,
            setRuntime: (runtime) => this.setRuntime(threadId, runtime),
            logger: this.logger.child('TOOL')
          });

          if (toolResult.cancelled) {
            throw new RunCancelledError(runState.cancelReason);
          }

          if (toolResult.ok) {
            this.logger.info('Tool call completed.', {
              threadId,
              toolName: toolCall.name,
              callId: toolCall.callId
            });
          } else {
            this.logger.warn('Tool call failed.', {
              threadId,
              toolName: toolCall.name,
              callId: toolCall.callId,
              error: toolResult.error || 'Unknown tool error'
            });
          }

          this.store.appendActivity(threadId, {
            kind: 'tool-result',
            status: toolResult.ok ? 'completed' : 'failed',
            toolName: toolCall.name,
            summary: toolResult.ok ? `${toolCall.name} completed` : `${toolCall.name} failed`,
            details: JSON.stringify(toolResult, null, 2)
          });
          this.notify({ type: 'thread-changed', threadId });

          pendingInput.push({
            type: 'function_call_output',
            call_id: toolCall.callId,
            output: JSON.stringify(toolResult)
          });
        }
      }

      this.store.appendMessage(threadId, {
        role: 'assistant',
        content: finalText
      });
      this.store.setThreadStatus(threadId, 'idle');
      this.clearRuntime(threadId);
      this.logger.info('Run completed successfully.', {
        threadId,
        finalText: progressSummary(finalText)
      });

      return { ok: true, text: finalText };
    } catch (error) {
      if (error instanceof RunCancelledError) {
        this.logger.warn('Run cancelled.', {
          threadId,
          reason: error.message
        });
        this.store.appendMessage(threadId, {
          role: 'assistant',
          content: 'Execution cancelled.'
        });
        this.store.setThreadStatus(threadId, 'idle');
        this.clearRuntime(threadId);
        return { ok: false, cancelled: true, error: error.message };
      }

      const friendlyError = formatProviderError(error);
      this.logger.error('Run failed.', {
        threadId,
        friendlyError,
        error
      });
      this.store.appendMessage(threadId, {
        role: 'assistant',
        content: friendlyError
      });
      this.store.setThreadStatus(threadId, 'error', friendlyError);
      this.setRuntime(threadId, {
        phase: 'error',
        summary: friendlyError,
        modelStep: '',
        toolName: '',
        commandLine: '',
        progressText: friendlyError,
        detailLines: ['error', friendlyError],
        canCancel: false,
        approvalRequest: null
      });
      this.notify({ type: 'thread-changed', threadId });
      return { ok: false, error: error.message };
    } finally {
      this.activeRuns.delete(threadId);
      runState.resolveFinished();
    }
  }
}

module.exports = {
  AgentService
};

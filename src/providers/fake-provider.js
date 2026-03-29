const path = require('path');

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);

    function onAbort() {
      clearTimeout(timer);
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    }

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

class FakeProvider {
  constructor({ projectRoot }) {
    this.projectRoot = projectRoot;
    this.responseCounter = 0;
  }

  async createResponse(payload) {
    this.responseCounter += 1;
    const id = `fake-response-${this.responseCounter}`;
    const functionOutputs = payload.input.filter((item) => item.type === 'function_call_output');
    const userItems = payload.input.filter((item) => item.role === 'user');
    const userTexts = userItems.map((item) => String(item.content || ''));

    if (functionOutputs.length > 0) {
      const latestOutput = JSON.parse(functionOutputs[functionOutputs.length - 1].output);
      if (!latestOutput.ok) {
        return {
          id,
          text: latestOutput.cancelled ? 'Execution cancelled.' : `The tool failed: ${latestOutput.error}`,
          toolCalls: [],
          raw: { id }
        };
      }

      if (latestOutput.toolName === 'read_file') {
        const firstLine = String(latestOutput.content || '').split(/\r?\n/)[0];
        return {
          id,
          text: `I read the file and the first line is: ${firstLine}`,
          toolCalls: [],
          raw: { id }
        };
      }

      if (latestOutput.toolName === 'exec_command') {
        if (latestOutput.launched) {
          return {
            id,
            text: `The local app or folder was opened with: ${latestOutput.commandLine}`,
            toolCalls: [],
            raw: { id }
          };
        }

        return {
          id,
          text: `The command completed.\n\nstdout:\n${latestOutput.stdout || '(empty)'}`.trim(),
          toolCalls: [],
          raw: { id }
        };
      }
    }

    const userItem = [...payload.input].reverse().find((item) => item.role === 'user');
    const userText = userItem?.content || '';
    const steerBaseMatch = userTexts.find((item) => /\[test\]\s*running steer base/i.test(item));
    if (steerBaseMatch) {
      const steerFollowUp = [...userTexts].reverse().find((item) => item !== steerBaseMatch);
      if (!steerFollowUp) {
        await delay(1500, payload.signal);
        return {
          id,
          text: 'Still working on the original request.',
          toolCalls: [],
          raw: { id }
        };
      }

      return {
        id,
        text: `Applied steer while running: ${steerFollowUp}`,
        toolCalls: [],
        raw: { id }
      };
    }

    if (/\[test\]\s*read sample/i.test(userText)) {
      return {
        id,
        text: 'I will inspect the sample file first.',
        toolCalls: [
          {
            id: `${id}-tool`,
            callId: `${id}-call-1`,
            name: 'read_file',
            arguments: {
              path: path.join(this.projectRoot, 'tests', 'fixtures', 'sample-note.txt')
            }
          }
        ],
        raw: { id }
      };
    }

    if (/\[test\]\s*exec hello/i.test(userText)) {
      return {
        id,
        text: 'I will run a short local command now.',
        toolCalls: [
          {
            id: `${id}-tool`,
            callId: `${id}-call-1`,
            name: 'exec_command',
            arguments: {
              command: 'cmd.exe',
              args: ['/c', 'echo', 'hello from Webex Cowork'],
              cwd: this.projectRoot,
              timeout_ms: 5000
            }
          }
        ],
        raw: { id }
      };
    }

    if (/\[test\]\s*exec slow/i.test(userText)) {
      return {
        id,
        text: 'I will start the command and keep it cancellable.',
        toolCalls: [
          {
            id: `${id}-tool`,
            callId: `${id}-call-1`,
            name: 'exec_command',
            arguments: {
              command: 'powershell.exe',
              args: ['-NoProfile', '-Command', 'Start-Sleep -Seconds 20; Write-Output "slow done"'],
              cwd: this.projectRoot,
              timeout_ms: 600000
            }
          }
        ],
        raw: { id }
      };
    }

    if (/\[test\]\s*exec progress/i.test(userText)) {
      return {
        id,
        text: 'I will run a command and report temporary output as it arrives.',
        toolCalls: [
          {
            id: `${id}-tool`,
            callId: `${id}-call-1`,
            name: 'exec_command',
            arguments: {
              command: 'powershell.exe',
              args: [
                '-NoProfile',
                '-Command',
                '$ProgressPreference="SilentlyContinue"; Write-Output "step 1"; Start-Sleep -Milliseconds 700; Write-Output "step 2"; Start-Sleep -Milliseconds 700; Write-Output "step 3"'
              ],
              cwd: this.projectRoot,
              timeout_ms: 600000
            }
          }
        ],
        raw: { id }
      };
    }

    if (/\[test\]\s*open folder/i.test(userText)) {
      return {
        id,
        text: 'I will open the project folder in Explorer.',
        toolCalls: [
          {
            id: `${id}-tool`,
            callId: `${id}-call-1`,
            name: 'exec_command',
            arguments: {
              command: 'explorer.exe',
              args: [this.projectRoot],
              cwd: this.projectRoot,
              timeout_ms: 600000
            }
          }
        ],
        raw: { id }
      };
    }

    if (/\[test\]\s*markdown/i.test(userText)) {
      return {
        id,
        text: '# Markdown Title\n\n- first item\n- second item\n\n```js\nconsole.log("hello");\n```\n\n| col | value |\n| --- | --- |\n| a | b |',
        toolCalls: [],
        raw: { id }
      };
    }

    return {
      id,
      text: `Fake provider reply: ${userText}`,
      toolCalls: [],
      raw: { id }
    };
  }
}

module.exports = {
  FakeProvider
};

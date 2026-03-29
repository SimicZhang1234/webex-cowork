const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { test, expect } = require('@playwright/test');
const { runToolCall, __internal } = require('../src/tool-runner');

let fixtureRoot;
let outsideRoot;

function writeFile(relativePath, content) {
  const absolutePath = path.join(fixtureRoot, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, content, 'utf8');
  return absolutePath;
}

function createThread(overrides = {}) {
  return {
    id: crypto.randomUUID(),
    soul: {
      name: 'Capability',
      instructions: '',
      allowedRoots: [fixtureRoot],
      blockedCommands: [],
      ...(overrides.soul || {})
    },
    steer: '',
    settings: {
      reasoningEffort: 'medium',
      commandTimeoutMs: 600000,
      ...(overrides.settings || {})
    },
    autoApproveRules: [...(overrides.autoApproveRules || [])]
  };
}

function createContext(thread, options = {}) {
  const globalRules = options.globalRules || [];
  const runtimePhases = [];
  let approvalCalls = 0;
  let approvalPayload = null;
  let cancelHandle = null;
  let cancelled = false;

  const store = {
    getGlobalRules: () => globalRules,
    addGlobalRule: (rule) => {
      globalRules.push(rule);
      return globalRules;
    },
    addThreadAutoApproveRule: (_threadId, rule) => {
      thread.autoApproveRules.push(rule);
      return thread.autoApproveRules;
    }
  };

  const context = {
    projectRoot: fixtureRoot,
    store,
    requestApproval: async (payload) => {
      approvalCalls += 1;
      approvalPayload = payload;
      if (options.requestApproval) {
        return options.requestApproval(payload);
      }
      return { approved: true, scope: 'once' };
    },
    isCancelled: () => (options.isCancelled ? options.isCancelled() : cancelled),
    registerCancelable: (fn) => {
      cancelHandle = () => {
        cancelled = true;
        fn();
      };
      return () => {
        if (cancelHandle === fn) {
          cancelHandle = null;
        }
      };
    },
    setRuntime: (runtime) => {
      runtimePhases.push(runtime.phase);
      if (options.setRuntime) {
        options.setRuntime(runtime);
      }
    }
  };

  return {
    context,
    store,
    runtimePhases,
    get approvalCalls() {
      return approvalCalls;
    },
    get approvalPayload() {
      return approvalPayload;
    },
    cancel() {
      if (cancelHandle) {
        cancelHandle();
      }
    }
  };
}

function readCall(filePath, extra = {}) {
  return {
    name: 'read_file',
    arguments: {
      path: filePath,
      ...extra
    }
  };
}

function execCall(command, args = [], extra = {}) {
  return {
    name: 'exec_command',
    arguments: {
      command,
      args,
      cwd: fixtureRoot,
      ...extra
    }
  };
}

async function runCall(call, threadOverrides = {}, contextOptions = {}) {
  const thread = createThread(threadOverrides);
  const helper = createContext(thread, contextOptions);
  const result = await runToolCall(call, thread, helper.context);
  return {
    result,
    thread,
    helper
  };
}

test.beforeAll(() => {
  fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-cap-'));
  outsideRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webex-cowork-cap-outside-'));

  writeFile('sample-note.txt', 'Alpha note line\nBravo note line\nCharlie note line\n');
  writeFile('fixture.md', '# Fixture\n\n- one\n- two\n');
  writeFile('config.json', '{\n  "name": "webex",\n  "mode": "test"\n}\n');
  writeFile('table.csv', 'name,value\nalpha,1\nbeta,2\n');
  writeFile('nested/info.txt', 'Nested fixture info\n');
  writeFile('long.txt', '0123456789abcdef'.repeat(900));
  fs.writeFileSync(path.join(outsideRoot, 'outside.txt'), 'outside file\n', 'utf8');
});

test.afterAll(() => {
  fs.rmSync(fixtureRoot, { recursive: true, force: true });
  fs.rmSync(outsideRoot, { recursive: true, force: true });
});

const tasks = [
  {
    name: '01 read_file reads the full sample note',
    run: async () => {
      const { result } = await runCall(readCall(path.join(fixtureRoot, 'sample-note.txt')));
      expect(result.ok).toBeTruthy();
      expect(result.content).toContain('Alpha note line');
      expect(result.content).toContain('Charlie note line');
    }
  },
  {
    name: '02 read_file reads the first line range',
    run: async () => {
      const { result } = await runCall(readCall(path.join(fixtureRoot, 'sample-note.txt'), { start_line: 1, end_line: 1 }));
      expect(result.content.trim()).toBe('Alpha note line');
    }
  },
  {
    name: '03 read_file reads the second line range',
    run: async () => {
      const { result } = await runCall(readCall(path.join(fixtureRoot, 'sample-note.txt'), { start_line: 2, end_line: 2 }));
      expect(result.content.trim()).toBe('Bravo note line');
    }
  },
  {
    name: '04 read_file reads the last line range',
    run: async () => {
      const { result } = await runCall(readCall(path.join(fixtureRoot, 'sample-note.txt'), { start_line: 3, end_line: 3 }));
      expect(result.content.trim()).toBe('Charlie note line');
    }
  },
  {
    name: '05 read_file reads the first two lines',
    run: async () => {
      const { result } = await runCall(readCall(path.join(fixtureRoot, 'sample-note.txt'), { start_line: 1, end_line: 2 }));
      expect(result.content).toContain('Alpha note line');
      expect(result.content).toContain('Bravo note line');
      expect(result.content).not.toContain('Charlie note line');
    }
  },
  {
    name: '06 read_file reads from the second line to the end',
    run: async () => {
      const { result } = await runCall(readCall(path.join(fixtureRoot, 'sample-note.txt'), { start_line: 2 }));
      expect(result.content).toContain('Bravo note line');
      expect(result.content).toContain('Charlie note line');
    }
  },
  {
    name: '07 read_file supports cwd relative paths',
    run: async () => {
      const { result } = await runCall(readCall('sample-note.txt', { cwd: fixtureRoot }));
      expect(result.ok).toBeTruthy();
      expect(result.content).toContain('Alpha note line');
    }
  },
  {
    name: '08 read_file reads markdown fixtures',
    run: async () => {
      const { result } = await runCall(readCall(path.join(fixtureRoot, 'fixture.md')));
      expect(result.content).toContain('# Fixture');
      expect(result.content).toContain('- one');
    }
  },
  {
    name: '09 read_file reads json fixtures',
    run: async () => {
      const { result } = await runCall(readCall(path.join(fixtureRoot, 'config.json')));
      expect(result.content).toContain('"name": "webex"');
    }
  },
  {
    name: '10 read_file reads csv fixtures',
    run: async () => {
      const { result } = await runCall(readCall(path.join(fixtureRoot, 'table.csv')));
      expect(result.content).toContain('alpha,1');
      expect(result.content).toContain('beta,2');
    }
  },
  {
    name: '11 read_file reads nested fixtures',
    run: async () => {
      const { result } = await runCall(readCall(path.join(fixtureRoot, 'nested', 'info.txt')));
      expect(result.content.trim()).toBe('Nested fixture info');
    }
  },
  {
    name: '12 read_file truncates long files',
    run: async () => {
      const { result } = await runCall(readCall(path.join(fixtureRoot, 'long.txt'), { max_bytes: 256 }));
      expect(result.truncated).toBeTruthy();
      expect(result.content.length).toBeLessThanOrEqual(256);
    }
  },
  {
    name: '13 read_file returns empty content beyond eof',
    run: async () => {
      const { result } = await runCall(readCall(path.join(fixtureRoot, 'sample-note.txt'), { start_line: 20, end_line: 25 }));
      expect(result.ok).toBeTruthy();
      expect(result.content).toBe('');
    }
  },
  {
    name: '14 read_file errors on missing files',
    run: async () => {
      const { result } = await runCall(readCall(path.join(fixtureRoot, 'missing.txt')));
      expect(result.ok).toBeFalsy();
      expect(result.error).toContain('does not exist');
    }
  },
  {
    name: '15 read_file blocks paths outside allowed roots',
    run: async () => {
      const { result } = await runCall(
        readCall(path.join(outsideRoot, 'outside.txt')),
        {
          soul: {
            allowedRoots: [fixtureRoot]
          }
        }
      );
      expect(result.ok).toBeFalsy();
      expect(result.error).toContain('outside allowed roots');
    }
  },
  {
    name: '16 read_file respects cancellation before start',
    run: async () => {
      const { result } = await runCall(
        readCall(path.join(fixtureRoot, 'sample-note.txt')),
        {},
        {
          isCancelled: () => true
        }
      );
      expect(result.cancelled).toBeTruthy();
    }
  },
  {
    name: '17 exec_command runs cmd echo',
    run: async () => {
      const { result } = await runCall(execCall('cmd.exe', ['/c', 'echo', 'hello capability']));
      expect(result.ok).toBeTruthy();
      expect(result.stdout.toLowerCase()).toContain('hello capability');
    }
  },
  {
    name: '18 exec_command runs powershell write-output',
    run: async () => {
      const { result } = await runCall(execCall('powershell.exe', ['-NoProfile', '-Command', 'Write-Output "hello from powershell"']));
      expect(result.ok).toBeTruthy();
      expect(result.stdout).toContain('hello from powershell');
    }
  },
  {
    name: '19 exec_command prints the working directory',
    run: async () => {
      const { result } = await runCall(execCall('powershell.exe', ['-NoProfile', '-Command', 'Get-Location | Select-Object -ExpandProperty Path']));
      expect(result.stdout.trim()).toBe(fixtureRoot);
    }
  },
  {
    name: '20 exec_command lists fixture files with dir',
    run: async () => {
      const { result } = await runCall(execCall('cmd.exe', ['/c', 'dir', 'sample-note.txt']));
      expect(result.stdout.toLowerCase()).toContain('sample-note.txt');
    }
  },
  {
    name: '21 exec_command locates cmd.exe',
    run: async () => {
      const { result } = await runCall(execCall('where.exe', ['cmd']));
      expect(result.ok).toBeTruthy();
      expect(result.stdout.toLowerCase()).toContain('cmd.exe');
    }
  },
  {
    name: '22 exec_command returns windows version text',
    run: async () => {
      const { result } = await runCall(execCall('cmd.exe', ['/c', 'ver']));
      expect(result.ok).toBeTruthy();
      expect(result.stdout.length).toBeGreaterThan(10);
    }
  },
  {
    name: '23 exec_command searches fixture content',
    run: async () => {
      const filePath = path.join(fixtureRoot, 'sample-note.txt');
      const { result } = await runCall(execCall('powershell.exe', ['-NoProfile', '-Command', `Select-String -Path '${filePath}' -Pattern 'Alpha'`]));
      expect(result.ok).toBeTruthy();
      expect(result.stdout).toContain('Alpha');
    }
  },
  {
    name: '24 exec_command counts lines with powershell',
    run: async () => {
      const filePath = path.join(fixtureRoot, 'sample-note.txt');
      const { result } = await runCall(
        execCall('powershell.exe', ['-NoProfile', '-Command', `(Get-Content '${filePath}').Count`])
      );
      expect(result.stdout.trim()).toBe('3');
    }
  },
  {
    name: '25 exec_command types a file with cmd',
    run: async () => {
      const { result } = await runCall(execCall('cmd.exe', ['/c', 'type', 'sample-note.txt']));
      expect(result.stdout).toContain('Bravo note line');
    }
  },
  {
    name: '26 exec_command parses json with powershell',
    run: async () => {
      const filePath = path.join(fixtureRoot, 'config.json');
      const { result } = await runCall(
        execCall('powershell.exe', [
          '-NoProfile',
          '-Command',
          `(Get-Content '${filePath}' -Raw | ConvertFrom-Json).name`
        ])
      );
      expect(result.stdout.trim()).toBe('webex');
    }
  },
  {
    name: '27 exec_command parses csv row counts',
    run: async () => {
      const filePath = path.join(fixtureRoot, 'table.csv');
      const { result } = await runCall(
        execCall('powershell.exe', ['-NoProfile', '-Command', `(Import-Csv '${filePath}').Count`])
      );
      expect(result.stdout.trim()).toBe('2');
    }
  },
  {
    name: '28 exec_command finds markdown headings',
    run: async () => {
      const filePath = path.join(fixtureRoot, 'fixture.md');
      const { result } = await runCall(
        execCall('powershell.exe', ['-NoProfile', '-Command', `Select-String -Path '${filePath}' -Pattern '^#'`])
      );
      expect(result.stdout).toContain('# Fixture');
    }
  },
  {
    name: '29 exec_command lists nested directory entries',
    run: async () => {
      const { result } = await runCall(execCall('powershell.exe', ['-NoProfile', '-Command', "Get-ChildItem '.\\nested' | Select-Object -ExpandProperty Name"]));
      expect(result.stdout).toContain('info.txt');
    }
  },
  {
    name: '30 exec_command surfaces nonzero exit codes',
    run: async () => {
      const { result } = await runCall(execCall('cmd.exe', ['/c', 'exit', '7']));
      expect(result.ok).toBeFalsy();
      expect(result.exitCode).toBe(7);
    }
  },
  {
    name: '31 exec_command allows longer tasks with the default timeout',
    run: async () => {
      const { result } = await runCall(
        execCall('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 1; Write-Output "done"'])
      );
      expect(result.ok).toBeTruthy();
      expect(result.stdout).toContain('done');
    }
  },
  {
    name: '32 exec_command times out when timeout is small',
    run: async () => {
      const { result } = await runCall(
        execCall('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 2; Write-Output "done"'], {
          timeout_ms: 1000
        })
      );
      expect(result.ok).toBeFalsy();
      expect(result.error).toContain('timed out');
    }
  },
  {
    name: '33 exec_command obeys soul blocked commands',
    run: async () => {
      const { result } = await runCall(
        execCall('powershell.exe', ['-NoProfile', '-Command', 'Remove-Item fake.txt']),
        {
          soul: {
            blockedCommands: ['Remove-Item']
          }
        }
      );
      expect(result.ok).toBeFalsy();
      expect(result.error).toContain('Soul blocked');
    }
  },
  {
    name: '34 exec_command returns denial when approval is rejected',
    run: async () => {
      const { result } = await runCall(
        execCall('cmd.exe', ['/c', 'echo', 'approval']),
        {},
        {
          requestApproval: async () => ({ approved: false, scope: 'once' })
        }
      );
      expect(result.ok).toBeFalsy();
      expect(result.error).toContain('User denied');
    }
  },
  {
    name: '35 exec_command thread auto allow skips future approvals',
    run: async () => {
      const call = execCall('cmd.exe', ['/c', 'echo', 'thread rule']);
      const thread = createThread();
      const first = createContext(thread, {
        requestApproval: async () => ({ approved: true, scope: 'thread' })
      });
      const firstResult = await runToolCall(call, thread, first.context);
      expect(firstResult.ok).toBeTruthy();
      expect(thread.autoApproveRules.length).toBe(1);

      const second = createContext(thread, {
        requestApproval: async () => {
          throw new Error('approval should have been skipped');
        }
      });
      const secondResult = await runToolCall(call, thread, second.context);
      expect(secondResult.ok).toBeTruthy();
      expect(second.approvalCalls).toBe(0);
    }
  },
  {
    name: '36 exec_command global auto allow skips future approvals across threads',
    run: async () => {
      const call = execCall('cmd.exe', ['/c', 'echo', 'global rule']);
      const globalRules = [];
      const firstThread = createThread();
      const first = createContext(firstThread, {
        globalRules,
        requestApproval: async () => ({ approved: true, scope: 'global' })
      });
      const firstResult = await runToolCall(call, firstThread, first.context);
      expect(firstResult.ok).toBeTruthy();
      expect(globalRules.length).toBe(1);

      const secondThread = createThread();
      const second = createContext(secondThread, {
        globalRules,
        requestApproval: async () => {
          throw new Error('approval should have been skipped');
        }
      });
      const secondResult = await runToolCall(call, secondThread, second.context);
      expect(secondResult.ok).toBeTruthy();
      expect(second.approvalCalls).toBe(0);
    }
  },
  {
    name: '37 dangerous commands never add thread auto-allow rules',
    run: async () => {
      const thread = createThread();
      const helper = createContext(thread, {
        requestApproval: async () => ({ approved: true, scope: 'thread' })
      });
      await runToolCall(execCall('cmd.exe', ['/c', 'del', 'missing-file.txt']), thread, helper.context);
      expect(thread.autoApproveRules.length).toBe(0);
    }
  },
  {
    name: '38 dangerous commands never add global auto-allow rules',
    run: async () => {
      const thread = createThread();
      const globalRules = [];
      const helper = createContext(thread, {
        globalRules,
        requestApproval: async () => ({ approved: true, scope: 'global' })
      });
      await runToolCall(execCall('cmd.exe', ['/c', 'del', 'missing-file.txt']), thread, helper.context);
      expect(globalRules.length).toBe(0);
    }
  },
  {
    name: '39 exec_command blocks cwd outside the allowed roots',
    run: async () => {
      const { result } = await runCall(
        {
          name: 'exec_command',
          arguments: {
            command: 'cmd.exe',
            args: ['/c', 'echo', 'outside cwd'],
            cwd: outsideRoot
          }
        },
        {
          soul: {
            allowedRoots: [fixtureRoot]
          }
        }
      );
      expect(result.ok).toBeFalsy();
      expect(result.error).toContain('outside allowed roots');
    }
  },
  {
    name: '40 exec_command respects the thread default timeout',
    run: async () => {
      const { result } = await runCall(
        execCall('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 2; Write-Output "done"']),
        {
          settings: {
            commandTimeoutMs: 1000
          }
        }
      );
      expect(result.ok).toBeFalsy();
      expect(result.error).toContain('timed out');
    }
  },
  {
    name: '41 exec_command cancellation stops long-running commands',
    run: async () => {
      const thread = createThread();
      const helper = createContext(thread);
      const promise = runToolCall(
        execCall('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 20; Write-Output "done"']),
        thread,
        helper.context
      );
      await new Promise((resolve) => setTimeout(resolve, 250));
      helper.cancel();
      const result = await promise;
      expect(result.cancelled).toBeTruthy();
    }
  },
  {
    name: '42 exec_command records runtime phases for approval and execution',
    run: async () => {
      const { helper } = await runCall(
        execCall('cmd.exe', ['/c', 'echo', 'runtime']),
        {},
        {
          requestApproval: async () => ({ approved: true, scope: 'once' })
        }
      );
      expect(helper.runtimePhases).toContain('awaiting_approval');
      expect(helper.runtimePhases).toContain('executing');
    }
  },
  {
    name: '43 exec_command approval payload exposes danger metadata',
    run: async () => {
      const { helper } = await runCall(
        execCall('cmd.exe', ['/c', 'del', 'file.txt']),
        {},
        {
          requestApproval: async () => ({ approved: false, scope: 'once' })
        }
      );
      expect(helper.approvalPayload.dangerous).toBeTruthy();
      expect(helper.approvalPayload.dangerReason).toContain('del');
    }
  },
  {
    name: '44 regular commands are not marked as launched applications',
    run: async () => {
      const { result } = await runCall(execCall('cmd.exe', ['/c', 'echo', 'not launched']));
      expect(result.launched).not.toBeTruthy();
    }
  },
  {
    name: '45 exec_command captures stdout and stderr separately',
    run: async () => {
      const { result } = await runCall(
        execCall('powershell.exe', [
          '-NoProfile',
          '-Command',
          'Write-Output "ok"; Write-Error "bad"; exit 1'
        ])
      );
      expect(result.ok).toBeFalsy();
      expect(result.stdout).toContain('ok');
      expect(result.stderr.toLowerCase()).toContain('bad');
    }
  },
  {
    name: '46 read_file and exec_command can be combined in one workflow',
    run: async () => {
      const read = await runCall(readCall(path.join(fixtureRoot, 'sample-note.txt'), { start_line: 1, end_line: 1 }));
      expect(read.result.content.trim()).toBe('Alpha note line');

      const exec = await runCall(
        execCall('powershell.exe', ['-NoProfile', '-Command', `(Get-Content '${path.join(fixtureRoot, 'sample-note.txt')}').Count`])
      );
      expect(exec.result.stdout.trim()).toBe('3');
    }
  },
  {
    name: '47 helper recognizes explorer folder launches',
    run: async () => {
      expect(__internal.shouldResolveOnSpawn('explorer.exe', [fixtureRoot])).toBeTruthy();
    }
  },
  {
    name: '48 helper recognizes cmd start launches',
    run: async () => {
      expect(__internal.shouldResolveOnSpawn('cmd.exe', ['/c', 'start', '', fixtureRoot])).toBeTruthy();
    }
  },
  {
    name: '49 helper leaves normal commands as blocking commands',
    run: async () => {
      expect(__internal.shouldResolveOnSpawn('cmd.exe', ['/c', 'echo', 'hello'])).toBeFalsy();
    }
  },
  {
    name: '50 thread auto allow rules stay exact and ask again on arg mismatch',
    run: async () => {
      const thread = createThread();
      const first = createContext(thread, {
        requestApproval: async () => ({ approved: true, scope: 'thread' })
      });
      const firstResult = await runToolCall(execCall('cmd.exe', ['/c', 'echo', 'hello']), thread, first.context);
      expect(firstResult.ok).toBeTruthy();
      expect(thread.autoApproveRules.length).toBe(1);

      const second = createContext(thread, {
        requestApproval: async () => ({ approved: false, scope: 'once' })
      });
      const secondResult = await runToolCall(execCall('cmd.exe', ['/c', 'echo', 'different']), thread, second.context);
      expect(secondResult.ok).toBeFalsy();
      expect(second.approvalCalls).toBe(1);
    }
  }
];

for (const task of tasks) {
  test(task.name, async () => {
    await task.run();
  });
}

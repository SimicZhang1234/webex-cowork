const fs = require('fs');
const path = require('path');
const util = require('util');

function ensureDir(targetPath) {
  fs.mkdirSync(targetPath, { recursive: true });
}

function clampText(value, maxLength = 4000) {
  const text = String(value || '');
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 3)}...`;
}

function serializeValue(value) {
  if (value instanceof Error) {
    return util.inspect(
      {
        name: value.name,
        message: value.message,
        stack: value.stack,
        code: value.code,
        status: value.status
      },
      {
        depth: 5,
        breakLength: 120,
        maxArrayLength: 20,
        maxStringLength: 800
      }
    );
  }

  if (typeof value === 'string') {
    return value;
  }

  return util.inspect(value, {
    depth: 5,
    breakLength: 120,
    maxArrayLength: 20,
    maxStringLength: 800
  });
}

function formatConsoleArgs(args) {
  return args.map((item) => serializeValue(item)).join(' ');
}

function createNullLogger() {
  return {
    debug() {},
    info() {},
    warn() {},
    error() {},
    child() {
      return this;
    }
  };
}

function createScopedLogger(writeLine, scope) {
  return {
    scope,
    child(nextScope) {
      return createScopedLogger(writeLine, nextScope);
    },
    debug(message, meta) {
      writeLine('DEBUG', scope, message, meta);
    },
    info(message, meta) {
      writeLine('INFO', scope, message, meta);
    },
    warn(message, meta) {
      writeLine('WARN', scope, message, meta);
    },
    error(message, meta) {
      writeLine('ERROR', scope, message, meta);
    }
  };
}

function createAppLogger({ dataDir, fileName = 'cowork.log' }) {
  ensureDir(dataDir);
  const filePath = path.join(dataDir, fileName);
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, '', 'utf8');
  }

  let consoleCaptureInstalled = false;
  let processHandlersInstalled = false;

  const writeLine = (level, scope, message, meta) => {
    const timestamp = new Date().toISOString();
    const messageText = clampText(serializeValue(message), 2400);
    const metaText =
      typeof meta === 'undefined' || meta === null || meta === ''
        ? ''
        : ` ${clampText(serializeValue(meta), 2400)}`;
    const line = `${timestamp} [${level}] [${scope}] ${messageText}${metaText}\n`;

    try {
      fs.appendFileSync(filePath, line, 'utf8');
    } catch (_error) {
      // Avoid throwing from the logger itself.
    }
  };

  const logger = createScopedLogger(writeLine, 'APP');
  logger.filePath = filePath;
  logger.installConsoleCapture = () => {
    if (consoleCaptureInstalled) {
      return;
    }
    consoleCaptureInstalled = true;

    const originalConsole = {
      log: console.log.bind(console),
      info: console.info.bind(console),
      warn: console.warn.bind(console),
      error: console.error.bind(console),
      debug: console.debug ? console.debug.bind(console) : console.log.bind(console)
    };

    const levelByMethod = {
      log: 'INFO',
      info: 'INFO',
      warn: 'WARN',
      error: 'ERROR',
      debug: 'DEBUG'
    };

    for (const methodName of Object.keys(levelByMethod)) {
      console[methodName] = (...args) => {
        writeLine(levelByMethod[methodName], 'CONSOLE', formatConsoleArgs(args));
        originalConsole[methodName](...args);
      };
    }
  };

  logger.installProcessHandlers = () => {
    if (processHandlersInstalled) {
      return;
    }
    processHandlersInstalled = true;

    process.on('uncaughtException', (error) => {
      writeLine('ERROR', 'PROCESS', 'uncaughtException', error);
    });

    process.on('unhandledRejection', (reason) => {
      writeLine('ERROR', 'PROCESS', 'unhandledRejection', reason);
    });
  };

  logger.logRendererMessage = (payload = {}) => {
    const normalizedLevel = String(payload.level || '').toUpperCase();
    const mappedLevel =
      {
        DEBUG: 'DEBUG',
        INFO: 'INFO',
        WARN: 'WARN',
        WARNING: 'WARN',
        ERROR: 'ERROR'
      }[normalizedLevel] ||
      {
        0: 'INFO',
        1: 'WARN',
        2: 'ERROR',
        3: 'INFO'
      }[String(payload.level)] ||
      'INFO';

    writeLine(mappedLevel, 'RENDERER', payload.message || '', {
      window: payload.window || 'main',
      sourceId: payload.sourceId || '',
      line: payload.line || '',
      meta: payload.meta || null
    });
  };

  return logger;
}

module.exports = {
  createAppLogger,
  createNullLogger
};

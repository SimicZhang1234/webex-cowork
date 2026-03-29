const net = require('net');

const DEFAULT_PROXY_CANDIDATES = [
  {
    host: '127.0.0.1',
    port: 7890,
    url: 'http://127.0.0.1:7890'
  },
  {
    host: '127.0.0.1',
    port: 7897,
    url: 'http://127.0.0.1:7897'
  }
];

function isLocalTcpPortOpen(host, port, timeoutMs = 300) {
  return new Promise((resolve) => {
    let settled = false;
    const socket = net.createConnection({
      host,
      port
    });

    const finish = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

async function detectLocalProxyUrl(options = {}) {
  const candidates = Array.isArray(options.candidates) && options.candidates.length
    ? options.candidates
    : DEFAULT_PROXY_CANDIDATES;
  const timeoutMs = Math.max(100, Math.min(Number(options.timeoutMs) || 300, 2000));

  for (const candidate of candidates) {
    if (await isLocalTcpPortOpen(candidate.host, candidate.port, timeoutMs)) {
      return candidate.url;
    }
  }

  return '';
}

module.exports = {
  DEFAULT_PROXY_CANDIDATES,
  detectLocalProxyUrl,
  isLocalTcpPortOpen
};

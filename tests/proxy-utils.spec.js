const net = require('net');
const { test, expect } = require('@playwright/test');
const { detectLocalProxyUrl } = require('../src/proxy-utils');

function listenOnRandomPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => socket.destroy());
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        server,
        port: address.port
      });
    });
  });
}

test('detectLocalProxyUrl returns the first reachable proxy candidate', async () => {
  const { server, port } = await listenOnRandomPort();

  try {
    const proxyUrl = await detectLocalProxyUrl({
      timeoutMs: 250,
      candidates: [
        {
          host: '127.0.0.1',
          port,
          url: `http://127.0.0.1:${port}`
        }
      ]
    });

    expect(proxyUrl).toBe(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('detectLocalProxyUrl returns an empty string when no candidate is reachable', async () => {
  const proxyUrl = await detectLocalProxyUrl({
    timeoutMs: 120,
    candidates: [
      {
        host: '127.0.0.1',
        port: 6553,
        url: 'http://127.0.0.1:6553'
      }
    ]
  });

  expect(proxyUrl).toBe('');
});

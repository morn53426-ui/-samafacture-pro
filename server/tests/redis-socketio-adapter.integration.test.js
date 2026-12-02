const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { createClient } = require('redis');
const { Server } = require('socket.io');
const { createAdapter } = require('@socket.io/redis-adapter');
const puppeteer = require('puppeteer');

const enabled = process.env.RUN_REDIS_SOCKETIO_INTEGRATION === 'true';

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve(server.address());
    });
  });
}

function closeSocketServer(io) {
  return new Promise(resolve => io.close(() => resolve()));
}

async function createRedisSocketInstance(redisUrl, html = null) {
  const httpServer = http.createServer();
  const io = new Server(httpServer, {
    serveClient: true,
    transports: ['websocket']
  });
  // Laisser Engine.IO traiter /socket.io/* ; le petit handler HTTP ne sert que /.
  httpServer.on('request', (req, res) => {
    if (req.url.startsWith('/socket.io/')) return;
    if (req.url !== '/') {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html || '<!doctype html><html><body>Socket.IO probe</body></html>');
  });
  const pub = createClient({ url: redisUrl });
  const sub = pub.duplicate();
  const onRedisError = err => {
    // The test also checks the received event; keep Redis errors visible in CI logs.
    process.stderr.write('Redis integration test client error: ' + err.message + '\n');
  };
  pub.on('error', onRedisError);
  sub.on('error', onRedisError);

  await Promise.all([pub.connect(), sub.connect()]);
  io.adapter(createAdapter(pub, sub));
  const address = await listen(httpServer);

  return {
    io,
    url: `http://127.0.0.1:${address.port}`,
    redisClients: [pub, sub]
  };
}

test('Redis adapter transmet un événement entre deux serveurs Socket.IO indépendants', {
  skip: !enabled,
  timeout: 30000
}, async () => {
  const redisUrl = process.env.REDIS_URL;
  assert.ok(redisUrl, 'REDIS_URL doit pointer vers le service Redis de CI.');

  const nonce = crypto.randomUUID();
  const room = 'redis-adapter-integration:' + nonce;
  const html = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Socket.IO Redis integration</title></head>
  <body>
    <script src="/socket.io/socket.io.js"></script>
    <script>
      window.receivedEvents = [];
      const socket = io({ transports: ['websocket'] });
      socket.on('connect', () => { window.socketConnected = true; });
      socket.on('connect_error', error => { window.socketError = error.message; });
      socket.on('redis-adapter-probe', payload => window.receivedEvents.push(payload));
    </script>
  </body>
</html>`;

  let browser = null;
  let instanceA = null;
  let instanceB = null;
  try {
    [instanceA, instanceB] = await Promise.all([
      createRedisSocketInstance(redisUrl),
      createRedisSocketInstance(redisUrl, html)
    ]);

    let resolveRoomJoined;
    let rejectRoomJoined;
    const roomJoined = new Promise((resolve, reject) => {
      resolveRoomJoined = resolve;
      rejectRoomJoined = reject;
    });
    instanceB.io.once('connection', socket => {
      Promise.resolve(socket.join(room)).then(resolveRoomJoined, rejectRoomJoined);
    });

    browser = await puppeteer.launch({
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    const page = await browser.newPage();
    await page.goto(instanceB.url, { waitUntil: 'domcontentloaded', timeout: 10000 });
    await page.waitForFunction(() => window.socketConnected === true || window.socketError, {
      timeout: 10000
    });
    const connectionState = await page.evaluate(() => ({
      connected: window.socketConnected === true,
      error: window.socketError || null
    }));
    assert.equal(connectionState.connected, true, 'le navigateur doit être connecté au serveur Socket.IO B');
    await roomJoined;

    // Laisser le client Redis subscriber finaliser son abonnement avant l'émission.
    await new Promise(resolve => setTimeout(resolve, 100));

    const payload = { nonce, origin: 'server-A' };
    instanceA.io.to(room).emit('redis-adapter-probe', payload);

    await page.waitForFunction(
      expected => window.receivedEvents.some(event => event.nonce === expected),
      { timeout: 10000 },
      nonce
    );
    const received = await page.evaluate(expected =>
      window.receivedEvents.find(event => event.nonce === expected) || null,
    nonce);
    assert.deepEqual(received, payload,
      'le serveur B doit recevoir via Redis l’événement émis uniquement par le serveur A');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (instanceA) await closeSocketServer(instanceA.io).catch(() => {});
    if (instanceB) await closeSocketServer(instanceB.io).catch(() => {});
    for (const client of [...(instanceA?.redisClients || []), ...(instanceB?.redisClients || [])]) {
      if (client.isOpen) await client.quit().catch(() => {});
    }
  }
});

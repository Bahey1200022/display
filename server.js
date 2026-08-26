const fs = require('fs');
const path = require('path');
const http = require('http');
const mqtt = require('mqtt');
const { WebSocketServer } = require('ws');

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    const value = trimmed.slice(idx + 1).trim();
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnv(path.join(__dirname, '.env'));

const {
  MQTT_HOST,
  MQTT_PORT = '1883',
  MQTT_USERNAME,
  MQTT_PASSWORD,
  MQTT_TOPIC,
  PORT,
  HTTP_PORT = PORT || '8787',
} = process.env;

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((req, res) => {
  const reqPath = req.url === '/' ? '/index.html' : req.url;
  const filePath = path.join(__dirname, 'public', reqPath);
  if (!filePath.startsWith(path.join(__dirname, 'public'))) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(payload) {
  const msg = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) client.send(msg);
  }
}

const mqttClient = mqtt.connect(`mqtt://${MQTT_HOST}:${MQTT_PORT}`, {
  username: MQTT_USERNAME,
  password: MQTT_PASSWORD,
  reconnectPeriod: 2000,
});

mqttClient.on('connect', () => {
  console.log(`Connected to MQTT broker ${MQTT_HOST}:${MQTT_PORT}`);
  mqttClient.subscribe(MQTT_TOPIC, (err) => {
    if (err) console.error('Subscribe error:', err.message);
    else console.log(`Subscribed to ${MQTT_TOPIC}`);
  });
  broadcast({ type: 'status', connected: true });
});

mqttClient.on('reconnect', () => broadcast({ type: 'status', connected: false }));
mqttClient.on('close', () => broadcast({ type: 'status', connected: false }));
mqttClient.on('error', (err) => console.error('MQTT error:', err.message));

const MAX_BATCH_SPAN_MS = 500;
const STEP_EMA_ALPHA = 0.2;
const lastMsgTime = {};
const stepEstimateMs = {};
const nextSampleTs = {};

mqttClient.on('message', (topic, message) => {
  let parsed;
  try {
    parsed = JSON.parse(message.toString());
  } catch {
    parsed = { raw: message.toString() };
  }
  const raw = Array.isArray(parsed) ? parsed : [parsed];

  // Some batches carry each real reading twice back-to-back; drop consecutive
  // exact duplicates so only real samples get plotted.
  const samples = raw.filter((s, i) => i === 0 || JSON.stringify(s) !== JSON.stringify(raw[i - 1]));

  // A topic can carry more than one physical device (they share a board and are
  // only distinguished by the `peer` field in the payload), and each publishes on
  // its own independent schedule. Pacing state has to be kept per peer, not per
  // topic — otherwise two interleaved devices look like one stream running at
  // their combined rate, which throws off every peer's own sample spacing.
  const peer = samples[0]?.peer ?? 0;
  const paceKey = `${topic}:${peer}`;

  const now = Date.now();
  const prev = lastMsgTime[paceKey];
  lastMsgTime[paceKey] = now;

  // The device's publish rate isn't a fixed known constant, so the per-sample
  // spacing has to be measured from delivery gaps rather than assumed. But
  // messages don't arrive evenly spaced over the network — they can queue up and
  // land back-to-back (gap ~0) right after a brief delay. Sizing a batch's own
  // step from its own instantaneous gap made a back-to-back message stack all of
  // its samples on the same timestamp. Instead, smooth the per-sample interval
  // across messages (skipping zero-gap readings so they can't collapse the
  // estimate) and pace samples off a virtual clock that keeps advancing between
  // messages, only resyncing forward toward `now` if it has fallen further behind
  // than a real stall would explain. Never resync backward — an anchor that's
  // briefly running ahead of `now` is invisible on the chart, but a backward jump
  // would draw a reversed segment.
  const span = prev != null ? Math.min(now - prev, MAX_BATCH_SPAN_MS) : 0;
  const instantStep = samples.length > 0 ? span / samples.length : 0;
  // A 1-sample message's own gap isn't a per-sample interval, it's just "however
  // long since the last publish" -- occasional singleton messages interleaved with
  // real multi-sample batches would otherwise inject wildly inflated readings into
  // the estimate (a 100ms gap misread as one 100ms-long sample) that a slow-moving
  // EMA can never fully recover from once biased upward.
  if (instantStep > 0 && samples.length > 1) {
    const prevStep = stepEstimateMs[paceKey];
    stepEstimateMs[paceKey] = prevStep == null ? instantStep : prevStep + STEP_EMA_ALPHA * (instantStep - prevStep);
  }
  const step = stepEstimateMs[paceKey] ?? instantStep;

  let start = nextSampleTs[paceKey];
  if (start == null || now - (start + step * samples.length) > MAX_BATCH_SPAN_MS) {
    start = now - step * samples.length;
  }

  samples.forEach((data, i) => {
    const ts = start + i * step;
    broadcast({ type: 'data', topic, data, ts });
  });
  nextSampleTs[paceKey] = start + step * samples.length;
});

server.listen(Number(HTTP_PORT), () => {
  console.log(`Dashboard: http://localhost:${HTTP_PORT}`);
});

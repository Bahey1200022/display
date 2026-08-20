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

mqttClient.on('message', (topic, message) => {
  let parsed;
  try {
    parsed = JSON.parse(message.toString());
  } catch {
    parsed = { raw: message.toString() };
  }
  const samples = Array.isArray(parsed) ? parsed : [parsed];
  const ts = Date.now();
  for (const data of samples) {
    broadcast({ type: 'data', topic, data, ts });
  }
});

server.listen(Number(HTTP_PORT), () => {
  console.log(`Dashboard: http://localhost:${HTTP_PORT}`);
});

/**
 * server.js – FarmGuard-AIoT Dashboard Server (TimescaleDB)
 * BCT 2308 – Embedded Systems and IoT – JKUAT
 *
 * Stack: Express · TimescaleDB (pg) · MQTT · WebSocket
 */

'use strict';

const express    = require('express');
const http       = require('http');
const WebSocket  = require('ws');
const mqtt       = require('mqtt');
const cors       = require('cors');
const path       = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

const { connect, query } = require('./config/db');
const migrate            = require('./migrate');
const seedUsers          = require('./seed');
const authRoutes         = require('./routes/authRoutes');
const sensorRoutes       = require('./routes/sensorRoutes');
const alertRoutes        = require('./routes/alertRoutes');
const irrigationRoutes   = require('./routes/irrigationRoutes');

// ── Express + HTTP + WebSocket ────────────────────────────────────
const app    = express();
const server = http.createServer(app);
const wss    = new WebSocket.Server({ server });

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));

app.use('/api/auth',       authRoutes);
app.use('/api/sensors',    sensorRoutes);
app.use('/api/alerts',     alertRoutes);
app.use('/api/irrigation', irrigationRoutes);

app.get('*', (_req, res) =>
  res.sendFile(path.join(__dirname, '../public/index.html'))
);

// ── WebSocket ─────────────────────────────────────────────────────
wss.on('connection', (ws) => {
  console.log('[WS] Client connected');
  ws.send(JSON.stringify({ type: 'CONNECTED', message: 'FarmGuard-AIoT live feed ready' }));
  ws.on('close', () => console.log('[WS] Client disconnected'));
});

function broadcast(data) {
  const msg = JSON.stringify(data);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) client.send(msg);
  });
}

// ── MQTT Client ───────────────────────────────────────────────────
const mqttClient = mqtt.connect(
  process.env.MQTT_BROKER_URL || 'mqtt://localhost:1883',
  {
    clientId       : `farmguard_server_${Math.random().toString(16).slice(2, 8)}`,
    username       : process.env.MQTT_USERNAME || '',
    password       : process.env.MQTT_PASSWORD || '',
    reconnectPeriod: 5000,
    keepalive      : 30,
  }
);

mqttClient.on('connect', () => {
  console.log(`[MQTT] Connected → ${process.env.MQTT_BROKER_URL || 'mqtt://localhost:1883'}`);
  mqttClient.subscribe('farmguard/#', { qos: 1 }, (err) => {
    if (err) console.error('[MQTT] Subscribe error:', err.message);
    else     console.log('[MQTT] Subscribed to farmguard/#');
  });
});

mqttClient.on('message', async (topic, message) => {
  try {
    const payload    = JSON.parse(message.toString());
    const parts      = topic.split('/');          // farmguard/<nodeId>/<sensorType>
    const nodeId     = parts[1] || 'unknown';
    const sensorType = parts[2] || 'generic';

    if (sensorType === 'cmd') return;             // ignore command echoes

    const value     = Number(payload.value);
    const unit      = payload.unit      || '';
    const rawAdc    = payload.rawADC    ?? null;
    const timestamp = payload.timestamp || new Date().toISOString();

    // ── Persist to TimescaleDB ──────────────────────────────────
    await query(`
      INSERT INTO sensor_readings (time, node_id, sensor_type, value, unit, raw_adc)
      VALUES ($1, $2, $3, $4, $5, $6)
    `, [timestamp, nodeId, sensorType, value, unit, rawAdc]);

    // ── Push live update to all dashboard clients ───────────────
    broadcast({
      type: 'SENSOR_UPDATE',
      data: { nodeId, sensorType, value, unit, timestamp },
    });

    // ── Threshold evaluation ────────────────────────────────────
    await evaluateThresholds({ nodeId, sensorType, value, unit });

    // ── Auto-irrigation logic ───────────────────────────────────
    await handleIrrigation({ nodeId, sensorType, value });

  } catch (err) {
    console.error('[MQTT] Processing error:', err.message);
  }
});

mqttClient.on('error', (err) => console.error('[MQTT] Error:', err.message));

// ── Thresholds ────────────────────────────────────────────────────
const THRESHOLDS = {
  soil_moisture: { min: 30,   max: 90   },
  temperature  : { min: 15,   max: 35   },
  humidity     : { min: 40,   max: 90   },
  co2          : { min: null, max: 2000 },
};

async function evaluateThresholds({ nodeId, sensorType, value, unit }) {
  const limits = THRESHOLDS[sensorType];
  if (!limits) return;

  const breachMin = limits.min !== null && value < limits.min;
  const breachMax = limits.max !== null && value > limits.max;
  if (!breachMin && !breachMax) return;

  const gap       = breachMin ? limits.min - value : value - limits.max;
  const severity  = gap > 15 ? 'HIGH' : gap > 5 ? 'MEDIUM' : 'LOW';
  const direction = breachMin ? 'below minimum' : 'above maximum';
  const message   = `[${nodeId}] ${sensorType} ${direction}: ${value}${unit}`;

  const { rows } = await query(`
    INSERT INTO alerts (node_id, sensor_type, value, threshold_min, threshold_max, severity, message)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    RETURNING *
  `, [nodeId, sensorType, value, limits.min, limits.max, severity, message]);

  broadcast({ type: 'ALERT', data: rows[0] });
  console.warn(`[ALERT] ${message} (${severity})`);
}

// ── Auto-Irrigation ───────────────────────────────────────────────
const AUTO_ON  = Number(process.env.IRRIGATION_ON_THRESHOLD  || 35);
const AUTO_OFF = Number(process.env.IRRIGATION_OFF_THRESHOLD || 70);

async function handleIrrigation({ nodeId, sensorType, value }) {
  if (sensorType !== 'soil_moisture') return;

  let action = null;
  if (value <= AUTO_ON)  action = 'ON';
  if (value >= AUTO_OFF) action = 'OFF';
  if (!action) return;

  mqttClient.publish(
    `farmguard/${nodeId}/cmd`,
    JSON.stringify({ relay: action, source: 'auto' }),
    { qos: 1 }
  );

  await query(`
    INSERT INTO irrigation_logs (node_id, action, trigger_type, soil_moisture)
    VALUES ($1, $2, 'AUTO', $3)
  `, [nodeId, action, value]);

  broadcast({ type: 'IRRIGATION_CMD', data: { nodeId, relay: action, trigger: 'auto' } });
  console.log(`[IRRIGATION] AUTO ${action} → ${nodeId} (moisture: ${value}%)`);
}

// ── Bootstrap ─────────────────────────────────────────────────────
async function bootstrap() {
  await connect();      // verify DB connection
  await migrate();      // run SQL migrations
  await seedUsers();    // create default users if none exist

  const PORT = process.env.PORT || 3000;
  server.listen(PORT, () =>
    console.log(`[SERVER] FarmGuard-AIoT running → http://localhost:${PORT}`)
  );
}

bootstrap().catch((err) => {
  console.error('[BOOT] Fatal error:', err.message);
  process.exit(1);
});

module.exports = { app, mqttClient, broadcast };

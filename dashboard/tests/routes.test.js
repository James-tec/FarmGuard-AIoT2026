/**
 * routes.test.js – FarmGuard-AIoT API Tests (TimescaleDB/pg)
 * BCT 2308 – Embedded Systems and IoT – JKUAT
 * Run: npm test
 */

'use strict';

const request  = require('supertest');
const bcrypt   = require('bcryptjs');
const jwt      = require('jsonwebtoken');
const { Pool } = require('pg');

const SECRET = process.env.JWT_SECRET || 'farmguard_dev_secret';

const testPool = new Pool({
  host    : process.env.DB_HOST     || 'localhost',
  port    : Number(process.env.DB_PORT) || 5432,
  database: 'farmguard_test',
  user    : process.env.DB_USER     || 'postgres',
  password: process.env.DB_PASSWORD || 'postgres',
});

let app, adminToken, viewerToken;

beforeAll(async () => {
  await testPool.query(`CREATE EXTENSION IF NOT EXISTS timescaledb CASCADE`);

  await testPool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY, name VARCHAR(100),
      email VARCHAR(150) UNIQUE, password TEXT,
      role VARCHAR(20) DEFAULT 'viewer',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )`);

  await testPool.query(`
    CREATE TABLE IF NOT EXISTS sensor_readings (
      time TIMESTAMPTZ DEFAULT NOW(), node_id VARCHAR(50),
      sensor_type VARCHAR(30), value DOUBLE PRECISION,
      unit VARCHAR(10) DEFAULT '', raw_adc INTEGER
    )`);

  await testPool.query(`
    CREATE TABLE IF NOT EXISTS alerts (
      id SERIAL PRIMARY KEY, node_id VARCHAR(50),
      sensor_type VARCHAR(30), value DOUBLE PRECISION,
      threshold_min DOUBLE PRECISION, threshold_max DOUBLE PRECISION,
      severity VARCHAR(10) DEFAULT 'MEDIUM', message TEXT,
      resolved BOOLEAN DEFAULT FALSE, resolved_at TIMESTAMPTZ,
      resolved_by VARCHAR(150), created_at TIMESTAMPTZ DEFAULT NOW()
    )`);

  await testPool.query(`
    CREATE TABLE IF NOT EXISTS irrigation_logs (
      id SERIAL PRIMARY KEY, node_id VARCHAR(50),
      action VARCHAR(5), trigger_type VARCHAR(10) DEFAULT 'MANUAL',
      soil_moisture DOUBLE PRECISION, duration_sec INTEGER,
      initiated_by VARCHAR(150), created_at TIMESTAMPTZ DEFAULT NOW()
    )`);

  process.env.DB_NAME = 'farmguard_test';
  app = require('./server/server').app;

  const hash = await bcrypt.hash('pass1234', 12);

  const { rows: [admin] } = await testPool.query(
    `INSERT INTO users (name, email, password, role)
     VALUES ('Admin','admin@test.ac.ke',$1,'admin')
     ON CONFLICT (email) DO UPDATE SET role='admin' RETURNING id`, [hash]);

  const { rows: [viewer] } = await testPool.query(
    `INSERT INTO users (name, email, password, role)
     VALUES ('Viewer','viewer@test.ac.ke',$1,'viewer')
     ON CONFLICT (email) DO UPDATE SET role='viewer' RETURNING id`, [hash]);

  adminToken  = jwt.sign({ id: admin.id  }, SECRET, { expiresIn: '1h' });
  viewerToken = jwt.sign({ id: viewer.id }, SECRET, { expiresIn: '1h' });
});

afterAll(async () => {
  await testPool.query(
    `DROP TABLE IF EXISTS irrigation_logs, alerts, sensor_readings, users CASCADE`
  );
  await testPool.end();
});

beforeEach(async () => {
  await testPool.query('DELETE FROM sensor_readings');
  await testPool.query('DELETE FROM alerts');
  await testPool.query('DELETE FROM irrigation_logs');
});

// ── Auth ──────────────────────────────────────────────────────────
describe('POST /api/auth/login', () => {
  it('returns JWT on valid credentials', async () => {
    const res = await request(app).post('/api/auth/login')
      .send({ email: 'admin@test.ac.ke', password: 'pass1234' });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
    expect(res.body.user.role).toBe('admin');
  });

  it('rejects wrong password', async () => {
    const res = await request(app).post('/api/auth/login')
      .send({ email: 'admin@test.ac.ke', password: 'wrong' });
    expect(res.status).toBe(401);
  });
});

// ── Sensors ───────────────────────────────────────────────────────
describe('GET /api/sensors', () => {
  it('returns 401 without token', async () => {
    expect((await request(app).get('/api/sensors')).status).toBe(401);
  });

  it('returns latest reading per node+type', async () => {
    await testPool.query(`
      INSERT INTO sensor_readings (time, node_id, sensor_type, value, unit) VALUES
      ('2024-01-01 10:00:00','field1','soil_moisture',45,'%'),
      ('2024-01-01 10:10:00','field1','soil_moisture',55,'%'),
      ('2024-01-01 10:05:00','field1','temperature',24,'°C')`);

    const res = await request(app).get('/api/sensors')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(2);
    const soil = res.body.data.find((r) => r.sensor_type === 'soil_moisture');
    expect(Number(soil.value)).toBe(55);
  });
});

describe('POST /api/sensors', () => {
  it('inserts a reading', async () => {
    const res = await request(app).post('/api/sensors')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nodeId: 'field1', sensorType: 'soil_moisture', value: 48, unit: '%' });
    expect(res.status).toBe(201);
    expect(Number(res.body.data.value)).toBe(48);
  });

  it('rejects missing fields', async () => {
    const res = await request(app).post('/api/sensors')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nodeId: 'field1' });
    expect(res.status).toBe(400);
  });
});

// ── Alerts ────────────────────────────────────────────────────────
describe('GET /api/alerts', () => {
  it('returns only unresolved alerts', async () => {
    await testPool.query(`
      INSERT INTO alerts (node_id, sensor_type, value, severity, message, resolved) VALUES
      ('field1','soil_moisture',5,'HIGH','Low soil',FALSE),
      ('field1','temperature',40,'MEDIUM','High temp',TRUE)`);

    const res = await request(app).get('/api/alerts')
      .set('Authorization', `Bearer ${viewerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(1);
    expect(res.body.data[0].severity).toBe('HIGH');
  });
});

describe('PATCH /api/alerts/:id/resolve', () => {
  it('marks alert resolved', async () => {
    const { rows: [a] } = await testPool.query(`
      INSERT INTO alerts (node_id, sensor_type, value, severity, message)
      VALUES ('field1','humidity',95,'MEDIUM','High humidity') RETURNING id`);

    const res = await request(app).patch(`/api/alerts/${a.id}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.resolved).toBe(true);
  });
});

// ── Irrigation ────────────────────────────────────────────────────
describe('GET /api/irrigation/logs', () => {
  it('returns log entries', async () => {
    await testPool.query(`
      INSERT INTO irrigation_logs (node_id, action, trigger_type, soil_moisture) VALUES
      ('field1','ON','AUTO',34), ('field1','OFF','MANUAL',72)`);

    const res = await request(app).get('/api/irrigation/logs')
      .set('Authorization', `Bearer ${viewerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(2);
  });
});

describe('POST /api/irrigation/control', () => {
  it('rejects viewer role', async () => {
    const res = await request(app).post('/api/irrigation/control')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ nodeId: 'field1', action: 'ON' });
    expect(res.status).toBe(403);
  });

  it('rejects missing nodeId', async () => {
    const res = await request(app).post('/api/irrigation/control')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'ON' });
    expect(res.status).toBe(400);
  });
});

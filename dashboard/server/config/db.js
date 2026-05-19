/**
 * db.js – TimescaleDB (PostgreSQL) connection pool
 * BCT 2308 – Embedded Systems and IoT – JKUAT
 */

'use strict';

const { Pool } = require('pg');

const pool = new Pool({
  host    : process.env.DB_HOST     || 'localhost',
  port    : Number(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME     || 'farmguard',
  user    : process.env.DB_USER     || 'postgres',
  password: process.env.DB_PASSWORD || 'postgres',
  max     : 10,
  idleTimeoutMillis   : 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  console.error('[DB] Unexpected pool error:', err.message);
});

// Parameterised query helper
async function query(text, params) {
  const start  = Date.now();
  const result = await pool.query(text, params);
  if (process.env.NODE_ENV !== 'production') {
    console.log(`[DB] ${Date.now() - start}ms → ${text.slice(0, 80).replace(/\s+/g, ' ')}`);
  }
  return result;
}

async function connect() {
  const client = await pool.connect();
  const { rows } = await client.query('SELECT version()');
  client.release();
  console.log(`[DB] TimescaleDB connected → ${rows[0].version.split(',')[0]}`);
}

module.exports = { pool, query, connect };

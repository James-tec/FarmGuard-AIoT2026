/**
 * migrate.js – Runs SQL migrations against TimescaleDB
 * Applies all .sql files in /migrations in order.
 */

'use strict';

const fs   = require('fs');
const path = require('path');
const { pool } = require('./config/db');

async function migrate() {
  const migrationsDir = path.join(__dirname, 'migrations');
  const files = fs.readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  // Track applied migrations
  await pool.query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      name       TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  for (const file of files) {
    const { rows } = await pool.query(
      'SELECT name FROM _migrations WHERE name = $1', [file]
    );
    if (rows.length > 0) {
      console.log(`[MIGRATE] Already applied: ${file}`);
      continue;
    }

    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await pool.query(sql);
    await pool.query('INSERT INTO _migrations (name) VALUES ($1)', [file]);
    console.log(`[MIGRATE] Applied: ${file}`);
  }

  console.log('[MIGRATE] All migrations up to date.');
}

module.exports = migrate;

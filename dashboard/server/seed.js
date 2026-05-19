/**
 * seed.js – FarmGuard-AIoT Default User Seeder (TimescaleDB)
 * BCT 2308 – Embedded Systems and IoT – JKUAT
 *
 * Creates default users if none exist.
 * Runs automatically on server start, or manually: node server/seed.js
 */

'use strict';

const bcrypt = require('bcryptjs');
const path   = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

const { query, connect } = require('./config/db');

const DEFAULT_USERS = [
  { name: 'Admin',    email: 'admin@farmguard.ac.ke',    password: 'farmguard2024', role: 'admin'    },
  { name: 'Operator', email: 'operator@farmguard.ac.ke', password: 'farmguard2024', role: 'operator' },
  { name: 'Viewer',   email: 'viewer@farmguard.ac.ke',   password: 'farmguard2024', role: 'viewer'   },
];

async function seedUsers() {
  const { rows } = await query('SELECT COUNT(*) AS count FROM users');
  if (Number(rows[0].count) > 0) {
    console.log(`[SEED] ${rows[0].count} user(s) exist – skipping seed.`);
    return;
  }

  for (const u of DEFAULT_USERS) {
    const hashed = await bcrypt.hash(u.password, 12);
    await query(
      `INSERT INTO users (name, email, password, role)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO NOTHING`,
      [u.name, u.email, hashed, u.role]
    );
    console.log(`[SEED] Created ${u.role}: ${u.email}`);
  }

  console.log('\n[SEED] ─────────────────────────────────────────────');
  console.log('[SEED] Default login credentials:');
  console.log('[SEED]   Admin    → admin@farmguard.ac.ke    / farmguard2024');
  console.log('[SEED]   Operator → operator@farmguard.ac.ke / farmguard2024');
  console.log('[SEED]   Viewer   → viewer@farmguard.ac.ke   / farmguard2024');
  console.log('[SEED] ─────────────────────────────────────────────');
  console.log('[SEED] Change passwords after first login!\n');
}

// Standalone run
if (require.main === module) {
  connect()
    .then(seedUsers)
    .then(() => { console.log('[SEED] Done.'); process.exit(0); })
    .catch((err) => { console.error('[SEED] Error:', err.message); process.exit(1); });
}

module.exports = seedUsers;

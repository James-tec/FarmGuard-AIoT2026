/**
 * irrigationRoutes.js – Irrigation control API (TimescaleDB/pg)
 * BCT 2308 – Embedded Systems and IoT – JKUAT
 */

'use strict';

const express    = require('express');
const { query }  = require('../config/db');
const { protect, restrictTo } = require('../middleware/authMiddleware');

const router = express.Router();

// GET /api/irrigation/logs?nodeId=field1&limit=50
router.get('/logs', protect, async (req, res) => {
  try {
    const nodeId = req.query.nodeId || '';
    const limit  = Math.min(Number(req.query.limit) || 50, 200);

    const { rows } = await query(`
      SELECT id, node_id, action, trigger_type,
             soil_moisture, duration_sec, initiated_by, created_at
      FROM irrigation_logs
      WHERE ($1 = '' OR node_id = $1)
      ORDER BY created_at DESC
      LIMIT $2
    `, [nodeId, limit]);

    res.json({ success: true, count: rows.length, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/irrigation/control – admin or operator only
router.post('/control', protect, restrictTo('admin', 'operator'), async (req, res) => {
  try {
    const { nodeId, action } = req.body;
    if (!nodeId || !['ON', 'OFF'].includes(action))
      return res.status(400).json({ success: false, message: 'nodeId and action (ON|OFF) required' });

    // Publish MQTT command
    const { mqttClient } = require('../server');
    mqttClient.publish(
      `farmguard/${nodeId}/cmd`,
      JSON.stringify({ relay: action, source: 'manual' }),
      { qos: 1 }
    );

    // Log to TimescaleDB
    const { rows } = await query(`
      INSERT INTO irrigation_logs (node_id, action, trigger_type, initiated_by)
      VALUES ($1, $2, 'MANUAL', $3)
      RETURNING *
    `, [nodeId, action, req.user.email]);

    res.json({ success: true, data: rows[0] });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;

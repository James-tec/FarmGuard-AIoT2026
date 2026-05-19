/**
 * sensorRoutes.js – Sensor data API (TimescaleDB/pg)
 * BCT 2308 – Embedded Systems and IoT – JKUAT
 *
 * TimescaleDB advantages used here:
 *   - time_bucket()         → fast time-series grouping
 *   - DISTINCT ON           → latest reading per node+type
 *   - Continuous aggregate  → pre-computed hourly rollups
 */

'use strict';

const express         = require('express');
const { query }       = require('../config/db');
const { protect }     = require('../middleware/authMiddleware');

const router = express.Router();

// GET /api/sensors – latest reading per node + sensorType
router.get('/', protect, async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT DISTINCT ON (node_id, sensor_type)
        time, node_id, sensor_type, value, unit, raw_adc
      FROM sensor_readings
      ORDER BY node_id, sensor_type, time DESC
    `);
    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/sensors/nodes – distinct node IDs
router.get('/nodes', protect, async (req, res) => {
  try {
    const { rows } = await query(
      'SELECT DISTINCT node_id FROM sensor_readings ORDER BY node_id'
    );
    res.json({ success: true, data: rows.map((r) => r.node_id) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/sensors/history?nodeId=field1&sensorType=soil_moisture&hours=24
router.get('/history', protect, async (req, res) => {
  try {
    const { nodeId = '', sensorType = '', hours = 24 } = req.query;

    // For ranges > 48h use the hourly continuous aggregate for performance
    const useAggregate = Number(hours) > 48;

    let sql, params;

    if (useAggregate) {
      sql = `
        SELECT
          bucket              AS time,
          node_id,
          sensor_type,
          avg_value           AS value,
          min_value,
          max_value,
          reading_count       AS count
        FROM sensor_readings_hourly
        WHERE bucket >= NOW() - ($1 || ' hours')::INTERVAL
          AND ($2 = '' OR node_id    = $2)
          AND ($3 = '' OR sensor_type = $3)
        ORDER BY bucket ASC
        LIMIT 2000
      `;
      params = [hours, nodeId, sensorType];
    } else {
      sql = `
        SELECT time, node_id, sensor_type, value, unit
        FROM sensor_readings
        WHERE time >= NOW() - ($1 || ' hours')::INTERVAL
          AND ($2 = '' OR node_id    = $2)
          AND ($3 = '' OR sensor_type = $3)
        ORDER BY time ASC
        LIMIT 2000
      `;
      params = [hours, nodeId, sensorType];
    }

    const { rows } = await query(sql, params);
    res.json({ success: true, count: rows.length, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/sensors/stats?nodeId=field1&sensorType=temperature
router.get('/stats', protect, async (req, res) => {
  try {
    const { nodeId = '', sensorType = '' } = req.query;

    const { rows } = await query(`
      SELECT
        node_id,
        sensor_type,
        ROUND(AVG(value)::NUMERIC, 2)  AS avg,
        ROUND(MIN(value)::NUMERIC, 2)  AS min,
        ROUND(MAX(value)::NUMERIC, 2)  AS max,
        COUNT(*)                        AS count,
        MAX(time)                       AS last_time
      FROM sensor_readings
      WHERE time >= NOW() - INTERVAL '24 hours'
        AND ($1 = '' OR node_id    = $1)
        AND ($2 = '' OR sensor_type = $2)
      GROUP BY node_id, sensor_type
      ORDER BY node_id, sensor_type
    `, [nodeId, sensorType]);

    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/sensors – manual insert (testing)
router.post('/', protect, async (req, res) => {
  try {
    const { nodeId, sensorType, value, unit = '', rawAdc = null, time } = req.body;
    if (!nodeId || !sensorType || value === undefined)
      return res.status(400).json({ success: false, message: 'nodeId, sensorType and value required' });

    const { rows } = await query(`
      INSERT INTO sensor_readings (time, node_id, sensor_type, value, unit, raw_adc)
      VALUES (COALESCE($1, NOW()), $2, $3, $4, $5, $6)
      RETURNING *
    `, [time || null, nodeId, sensorType, value, unit, rawAdc]);

    res.status(201).json({ success: true, data: rows[0] });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

module.exports = router;

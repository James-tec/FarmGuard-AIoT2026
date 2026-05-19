/**
 * alertRoutes.js – Alert API (TimescaleDB/pg)
 * BCT 2308 – Embedded Systems and IoT – JKUAT
 */

'use strict';

const express    = require('express');
const { query }  = require('../config/db');
const { protect, restrictTo } = require('../middleware/authMiddleware');

const router = express.Router();

// GET /api/alerts?resolved=false&limit=100
router.get('/', protect, async (req, res) => {
  try {
    const resolved = req.query.resolved === 'true';
    const limit    = Math.min(Number(req.query.limit) || 100, 500);

    const { rows } = await query(`
      SELECT id, node_id, sensor_type, value,
             threshold_min, threshold_max, severity,
             message, resolved, resolved_at, resolved_by, created_at
      FROM alerts
      WHERE resolved = $1
      ORDER BY created_at DESC
      LIMIT $2
    `, [resolved, limit]);

    res.json({ success: true, count: rows.length, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PATCH /api/alerts/:id/resolve
router.patch('/:id/resolve', protect, async (req, res) => {
  try {
    const { rows } = await query(`
      UPDATE alerts
      SET resolved = TRUE, resolved_at = NOW(), resolved_by = $1
      WHERE id = $2
      RETURNING *
    `, [req.user.email, req.params.id]);

    if (!rows.length)
      return res.status(404).json({ success: false, message: 'Alert not found' });

    res.json({ success: true, data: rows[0] });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE /api/alerts/resolved – admin only
router.delete('/resolved', protect, restrictTo('admin'), async (req, res) => {
  try {
    const { rowCount } = await query('DELETE FROM alerts WHERE resolved = TRUE');
    res.json({ success: true, deleted: rowCount });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;

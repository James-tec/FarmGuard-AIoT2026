/**
 * authMiddleware.js – JWT protect + role guard (TimescaleDB/pg)
 * BCT 2308 – Embedded Systems and IoT – JKUAT
 */

'use strict';

const jwt       = require('jsonwebtoken');
const { query } = require('../config/db');

const SECRET = process.env.JWT_SECRET || 'farmguard_dev_secret';

exports.protect = async (req, res, next) => {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer '))
      return res.status(401).json({ success: false, message: 'Not authenticated' });

    const token   = header.split(' ')[1];
    const decoded = jwt.verify(token, SECRET);

    const { rows } = await query(
      'SELECT id, name, email, role FROM users WHERE id = $1',
      [decoded.id]
    );
    if (!rows.length)
      return res.status(401).json({ success: false, message: 'User not found' });

    req.user = rows[0];
    next();
  } catch {
    res.status(401).json({ success: false, message: 'Invalid or expired token' });
  }
};

exports.restrictTo = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role))
    return res.status(403).json({ success: false, message: 'Access denied' });
  next();
};

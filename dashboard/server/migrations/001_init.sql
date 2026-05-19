-- ============================================================
-- FarmGuard-AIoT – TimescaleDB Schema Migration
-- BCT 2308 – Embedded Systems and IoT – JKUAT
-- Run once: psql -U postgres -d farmguard -f 001_init.sql
-- ============================================================

-- Enable TimescaleDB extension
CREATE EXTENSION IF NOT EXISTS timescaledb CASCADE;

-- ── Users ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
    id         SERIAL PRIMARY KEY,
    name       VARCHAR(100)        NOT NULL,
    email      VARCHAR(150)        UNIQUE NOT NULL,
    password   TEXT                NOT NULL,
    role       VARCHAR(20)         NOT NULL DEFAULT 'viewer'
                  CHECK (role IN ('admin', 'operator', 'viewer')),
    created_at TIMESTAMPTZ         NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ         NOT NULL DEFAULT NOW()
);

-- ── Sensor Readings (TimescaleDB hypertable) ───────────────
CREATE TABLE IF NOT EXISTS sensor_readings (
    time        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    node_id     VARCHAR(50)   NOT NULL,
    sensor_type VARCHAR(30)   NOT NULL
                  CHECK (sensor_type IN
                    ('soil_moisture','temperature','humidity',
                     'light','rain','co2','generic')),
    value       DOUBLE PRECISION NOT NULL,
    unit        VARCHAR(10)   NOT NULL DEFAULT '',
    raw_adc     INTEGER
);

-- Convert to hypertable partitioned by time (7-day chunks)
SELECT create_hypertable(
  'sensor_readings', 'time',
  chunk_time_interval => INTERVAL '7 days',
  if_not_exists => TRUE
);

-- Indexes for fast node + type queries
CREATE INDEX IF NOT EXISTS idx_sr_node_type
    ON sensor_readings (node_id, sensor_type, time DESC);

-- Auto-drop chunks older than 90 days
SELECT add_retention_policy(
  'sensor_readings',
  INTERVAL '90 days',
  if_not_exists => TRUE
);

-- ── Alerts ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS alerts (
    id           SERIAL PRIMARY KEY,
    node_id      VARCHAR(50)       NOT NULL,
    sensor_type  VARCHAR(30)       NOT NULL,
    value        DOUBLE PRECISION  NOT NULL,
    threshold_min DOUBLE PRECISION,
    threshold_max DOUBLE PRECISION,
    severity     VARCHAR(10)       NOT NULL DEFAULT 'MEDIUM'
                   CHECK (severity IN ('LOW','MEDIUM','HIGH')),
    message      TEXT              NOT NULL,
    resolved     BOOLEAN           NOT NULL DEFAULT FALSE,
    resolved_at  TIMESTAMPTZ,
    resolved_by  VARCHAR(150),
    created_at   TIMESTAMPTZ       NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_alerts_resolved
    ON alerts (resolved, created_at DESC);

-- ── Irrigation Log ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS irrigation_logs (
    id            SERIAL PRIMARY KEY,
    node_id       VARCHAR(50)      NOT NULL,
    action        VARCHAR(5)       NOT NULL CHECK (action IN ('ON','OFF')),
    trigger_type  VARCHAR(10)      NOT NULL DEFAULT 'MANUAL'
                    CHECK (trigger_type IN ('AUTO','MANUAL')),
    soil_moisture DOUBLE PRECISION,
    duration_sec  INTEGER,
    initiated_by  VARCHAR(150),
    created_at    TIMESTAMPTZ      NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_irr_node
    ON irrigation_logs (node_id, created_at DESC);

-- ── Continuous Aggregate: hourly averages ──────────────────
-- Provides fast rollups for history charts over long periods
CREATE MATERIALIZED VIEW IF NOT EXISTS sensor_readings_hourly
WITH (timescaledb.continuous) AS
    SELECT
        time_bucket('1 hour', time) AS bucket,
        node_id,
        sensor_type,
        AVG(value)  AS avg_value,
        MIN(value)  AS min_value,
        MAX(value)  AS max_value,
        COUNT(*)    AS reading_count
    FROM sensor_readings
    GROUP BY bucket, node_id, sensor_type
WITH NO DATA;

-- Refresh policy: keep hourly view up-to-date
SELECT add_continuous_aggregate_policy(
  'sensor_readings_hourly',
  start_offset => INTERVAL '3 hours',
  end_offset   => INTERVAL '1 hour',
  schedule_interval => INTERVAL '1 hour',
  if_not_exists => TRUE
);

# FarmGuard-AIoT – System Design Document

**Course:** BCT 2308 – Embedded Systems and IoT  
**Institution:** JKUAT, Department of Computing  
**System:** Smart Irrigation and Microclimate Monitoring System

---

## 1. Project Overview

FarmGuard-AIoT is an end-to-end IoT system that monitors microclimate and soil conditions across multiple field nodes and automatically controls irrigation based on real-time sensor data. The dashboard provides live visualization, historical trend analysis, alert management, and manual override control.

---

## 2. System Architecture

### 2.1 Layers

| Layer | Technology | Role |
|-------|-----------|------|
| Sensor/Actuator | DHT22, BH1750, Capacitive moisture, Rain sensor, Relay | Physical measurement & control |
| Microcontroller | ESP32 (Arduino framework) | Data acquisition, WiFi/MQTT |
| Transport | MQTT (Mosquitto broker) | Lightweight pub/sub messaging |
| Backend | Node.js + Express + TimescaleDB | Data persistence, business logic, API |
| Real-time | WebSocket (ws library) | Live dashboard push |
| Frontend | HTML + CSS + Chart.js | Browser-based dashboard |

### 2.2 MQTT Topic Schema

```
farmguard/<nodeId>/<sensorType>   ← sensor data (ESP32 → broker → server)
farmguard/<nodeId>/cmd            ← actuator commands (server → broker → ESP32)
```

Example topics:
- `farmguard/field1/soil_moisture`
- `farmguard/field2/temperature`
- `farmguard/field1/cmd`  → `{"relay":"ON","source":"auto"}`

---

## 3. Sensor Specifications

| Sensor | Type | Range | Interface | Pin |
|--------|------|-------|-----------|-----|
| DHT22 | Temperature | -40 to 80°C | Digital | GPIO 4 |
| DHT22 | Humidity | 0–100% RH | Digital | GPIO 4 |
| Capacitive Moisture | Soil Moisture | 0–100% | Analog ADC | GPIO 34 |
| BH1750 | Light Intensity | 1–65535 lux | I2C (SDA/SCL) | GPIO 21/22 |
| Rain Sensor | Precipitation | 0–50 mm proxy | Analog ADC | GPIO 35 |
| Relay Module | Actuator | ON/OFF | Digital | GPIO 27 |

### 3.1 Soil Moisture Calibration

The capacitive sensor returns raw ADC values (0–4095). Calibrate by:
1. Reading ADC in open air → set `SOIL_AIR_VAL` (typically ~3300)
2. Reading ADC submerged in water → set `SOIL_WATER_VAL` (typically ~1500)
3. The firmware maps the range linearly to 0–100%

---

## 4. Alert Thresholds

| Sensor | Min | Max | Severity Logic |
|--------|-----|-----|----------------|
| Soil Moisture | 30% | 90% | Gap > 15 → HIGH, Gap > 5 → MEDIUM, else LOW |
| Temperature | 15°C | 35°C | Same |
| Humidity | 40% | 90% | Same |
| CO₂ | — | 2000 ppm | Same |

---

## 5. Auto-Irrigation Logic

```
IF soil_moisture <= IRRIGATION_ON_THRESHOLD (default 35%)
    → Publish relay ON to farmguard/<nodeId>/cmd
    → Log IrrigationLog {action: ON, trigger: AUTO}

IF soil_moisture >= IRRIGATION_OFF_THRESHOLD (default 70%)
    → Publish relay OFF to farmguard/<nodeId>/cmd
    → Log IrrigationLog {action: OFF, trigger: AUTO}
```

Thresholds configurable via environment variables: `IRRIGATION_ON_THRESHOLD`, `IRRIGATION_OFF_THRESHOLD`.

---

## 6. REST API Reference

### Auth
| Method | Path | Body | Response |
|--------|------|------|----------|
| POST | `/api/auth/register` | `{name, email, password, role}` | `{token, user}` |
| POST | `/api/auth/login` | `{email, password}` | `{token, user}` |

### Sensors (JWT required)
| Method | Path | Query Params | Response |
|--------|------|-------------|----------|
| GET | `/api/sensors` | — | Latest reading per node+type |
| GET | `/api/sensors/nodes` | — | List of distinct nodeIds |
| GET | `/api/sensors/history` | `nodeId, sensorType, hours` | Time-series array |
| GET | `/api/sensors/stats` | `nodeId, sensorType` | min/max/avg/count |
| POST | `/api/sensors` | — | Create reading (testing) |

### Alerts (JWT required)
| Method | Path | Notes |
|--------|------|-------|
| GET | `/api/alerts` | `?resolved=false` (default) |
| PATCH | `/api/alerts/:id/resolve` | Marks resolved |
| DELETE | `/api/alerts/resolved` | Admin only |

### Irrigation (JWT required)
| Method | Path | Notes |
|--------|------|-------|
| GET | `/api/irrigation/logs` | `?nodeId=field1` filter |
| POST | `/api/irrigation/control` | `{nodeId, action}` – admin/operator only |

---

## 7. User Roles

| Role | Permissions |
|------|------------|
| admin | All endpoints including DELETE alerts, irrigation control |
| operator | Sensor read, irrigation control, alert view/resolve |
| viewer | Sensor read, alert view only |

---

## 8. Data Retention

- `SensorReading` documents auto-expire after **90 days** via TimescaleDB TTL index
- `Alert` and `IrrigationLog` documents are retained indefinitely (manual cleanup via admin API)

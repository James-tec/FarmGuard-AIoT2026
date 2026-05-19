# 🌿 FarmGuard-AIoT

**Smart Irrigation and Microclimate Monitoring System**  
BCT 2308 – Embedded Systems and IoT – JKUAT, Department of Computing

---

## Project Structure

```
FarmGuard-AIoT/
├── firmware/
│   ├── main.ino                  # ESP32 Arduino sketch
│   ├── config.h                  # WiFi/MQTT credentials (do not commit)
│   ├── libraries.txt             # Arduino library list
│   └── simulate_sensors.py       # Python MQTT simulator (no hardware needed)
│
├── dashboard/
│   ├── public/
│   │   ├── index.html            # Single-page dashboard
│   │   ├── css/style.css         # Dark agricultural theme
│   │   └── js/
│   │       ├── api.js            # REST API wrapper
│   │       └── dashboard.js      # UI logic, WebSocket, Chart.js
│   ├── server/
│   │   ├── server.js             # Main entry: Express + MQTT + WebSocket
│   │   ├── config/db.js          # TimescaleDB connection
│   │   ├── models/               # Mongoose schemas
│   │   │   ├── SensorReading.js
│   │   │   ├── Alert.js
│   │   │   ├── IrrigationLog.js
│   │   │   └── User.js
│   │   ├── routes/               # REST API routes
│   │   │   ├── authRoutes.js
│   │   │   ├── sensorRoutes.js
│   │   │   ├── alertRoutes.js
│   │   │   └── irrigationRoutes.js
│   │   └── middleware/
│   │       └── authMiddleware.js # JWT protect + role guard
│   ├── tests/
│   │   └── routes.test.js        # Jest + Supertest API tests
│   ├── Dockerfile
│   └── package.json
│
├── diagrams/
│   ├── system_architecture.mermaid
│   └── database_schema.mermaid
│
├── docs/
│   └── system_design.md
│
├── test_logs/
│   └── simulation_test_log.txt
│
├── screenshots/                  # Add dashboard screenshots here
│
├── docker-compose.yml            # TimescaleDB + Mosquitto + backend
├── mosquitto.conf
├── .env.example
├── .gitignore
└── README.md
```

---

## Quick Start

### Option A – Docker (Recommended)

```bash
# 1. Copy and configure environment
cp .env.example .env

# 2. Start all services (TimescaleDB + Mosquitto + backend)
docker-compose up -d

# 3. Open dashboard
open http://localhost:3000
```

### Option B – Manual

```bash
# Prerequisites: Node.js 18+, TimescaleDB, Mosquitto

# 1. Install dependencies
cd dashboard && cd dashboard && npm install

# 2. Configure environment
cp ../.env.example .env   # edit with your values

# 3. Start backend
npm run dev       # development (nodemon)
npm start         # production
```

---

## Testing Without Hardware

```bash
pip install paho-mqtt

# Basic (localhost, 5s interval, 2 nodes)
python firmware/simulate_sensors.py

# Custom
python firmware/simulate_sensors.py \
  --broker 192.168.1.100 \
  --nodes field1 field2 greenhouse1 \
  --interval 3
```

---

## Flashing the ESP32

1. Open `firmware/main.ino` in Arduino IDE
2. Copy `firmware/config.h` → fill in WiFi + MQTT credentials
3. Install libraries from `firmware/libraries.txt`
4. Select board: **ESP32 Dev Module**, port: your COM/ttyUSB
5. Flash and monitor at 115200 baud

---

## Running Tests

```bash
cd dashboard
npm test
```

---

## Dashboard Features

| Section | Features |
|---------|----------|
| Overview | Live sensor cards per node with progress bar, colour-coded by type, WebSocket real-time updates |
| Irrigation | Manual ON/OFF relay control per node, irrigation event log, auto-control status |
| History | Time-series chart (Chart.js), node + sensor + time range filter, min/avg/max stats |
| Alerts | Active alert list with severity, one-click resolve, live badge count |

---

## MQTT Topics

| Direction | Topic | Payload |
|-----------|-------|---------|
| ESP32 → Broker | `farmguard/<nodeId>/soil_moisture` | `{"value":48.3,"unit":"%","timestamp":"..."}` |
| ESP32 → Broker | `farmguard/<nodeId>/temperature` | `{"value":25.1,"unit":"°C","timestamp":"..."}` |
| Server → ESP32 | `farmguard/<nodeId>/cmd` | `{"relay":"ON","source":"auto"}` |

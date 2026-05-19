#!/usr/bin/env python3
"""
simulate_sensors.py – FarmGuard-AIoT MQTT Sensor Simulator
Publishes realistic sensor data for dashboard testing (no hardware needed).

Usage:
  pip install paho-mqtt
  python simulate_sensors.py
  python simulate_sensors.py --broker 192.168.1.100 --nodes field1 field2 --interval 5
"""

import argparse
import json
import math
import random
import time
from datetime import datetime, timezone

import paho.mqtt.client as mqtt

# ── CLI Args ──────────────────────────────────────────────────────
parser = argparse.ArgumentParser(description="FarmGuard-AIoT Sensor Simulator")
parser.add_argument("--broker",   default="localhost")
parser.add_argument("--port",     type=int, default=1883)
parser.add_argument("--interval", type=float, default=5.0)
parser.add_argument("--nodes",    nargs="+", default=["field1", "field2"])
args = parser.parse_args()

# ── Initial State ─────────────────────────────────────────────────
state = {
    node: {
        "soil_moisture": random.uniform(40, 60),
        "temperature"  : random.uniform(22, 28),
        "humidity"     : random.uniform(55, 75),
        "light"        : random.uniform(10000, 60000),
        "rain"         : 0.0,
        "relay"        : False,
    }
    for node in args.nodes
}

def mean_revert(val, center, noise, drift=0.08):
    return val + random.gauss(0, noise) + drift * (center - val)

def utc_now():
    return datetime.now(timezone.utc).isoformat()

# ── MQTT ──────────────────────────────────────────────────────────
def on_connect(client, userdata, flags, rc):
    print(f"[MQTT] Connected ({rc})")
    # Subscribe to relay commands so simulator respects them
    for node in args.nodes:
        client.subscribe(f"farmguard/{node}/cmd")

def on_message(client, userdata, msg):
    try:
        payload = json.loads(msg.payload)
        node = msg.topic.split("/")[1]
        relay = payload.get("relay", "").upper()
        if node in state:
            state[node]["relay"] = (relay == "ON")
            print(f"[CMD] Relay {relay} → {node}")
    except Exception as e:
        print(f"[CMD] Parse error: {e}")

client = mqtt.Client(client_id="farmguard_simulator")
client.on_connect = on_connect
client.on_message = on_message

print(f"[SIM] Connecting to {args.broker}:{args.port} …")
client.connect(args.broker, args.port, keepalive=60)
client.loop_start()
time.sleep(1)

tick = 0
print(f"[SIM] Publishing for nodes: {args.nodes} every {args.interval}s\n")

try:
    while True:
        tick += 1
        hour = datetime.now().hour  # simulate day/night light cycle

        for node in args.nodes:
            s = state[node]

            # Soil moisture drops slowly; rises when relay ON
            if s["relay"]:
                s["soil_moisture"] = min(95, s["soil_moisture"] + random.uniform(0.5, 1.5))
            else:
                s["soil_moisture"] = max(10, mean_revert(s["soil_moisture"], 45, 0.3))

            # Temperature follows ambient profile
            s["temperature"] = mean_revert(s["temperature"], 25 + 4 * math.sin(tick / 72), 0.3)

            # Humidity inverse to temperature
            s["humidity"] = mean_revert(s["humidity"], 80 - s["temperature"], 0.5)
            s["humidity"] = max(20, min(100, s["humidity"]))

            # Light: high midday, zero at night
            light_center = 50000 * max(0, math.sin(math.pi * (hour - 6) / 12)) if 6 < hour < 18 else 0
            s["light"] = max(0, mean_revert(s["light"], light_center, 1000))

            # Rain: random sparse events
            s["rain"] = random.choices([0, random.uniform(0.1, 5)], weights=[0.92, 0.08])[0]

            # Occasional alert trigger (every ~30 ticks)
            if tick % 30 == 0 and random.random() < 0.25:
                s["soil_moisture"] = random.choice([5.0, 98.0])  # Out of range

            sensors = [
                ("soil_moisture", s["soil_moisture"], "%"),
                ("temperature",   s["temperature"],   "°C"),
                ("humidity",      s["humidity"],       "%"),
                ("light",         s["light"],          "lux"),
                ("rain",          s["rain"],           "mm"),
            ]

            for sensor_type, value, unit in sensors:
                payload = json.dumps({
                    "value"    : round(value, 2),
                    "unit"     : unit,
                    "timestamp": utc_now(),
                })
                topic = f"farmguard/{node}/{sensor_type}"
                client.publish(topic, payload, qos=1)
                print(f"[→] {topic}: {value:.2f} {unit}")

        print(f"── tick {tick} ─ relay: { {n: ('ON' if state[n]['relay'] else 'OFF') for n in args.nodes} } ──\n")
        time.sleep(args.interval)

except KeyboardInterrupt:
    print("\n[SIM] Stopped.")
    client.loop_stop()
    client.disconnect()

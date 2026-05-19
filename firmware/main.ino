/**
 * FarmGuard-AIoT Firmware
 * Smart Irrigation & Microclimate Monitoring Node
 * BCT 2308 – Embedded Systems and IoT – JKUAT, Department of Computing
 *
 * Hardware:
 *   - ESP32 Dev Module
 *   - DHT22       → Temperature & Humidity
 *   - Capacitive Soil Moisture Sensor (analog)
 *   - BH1750      → Light intensity (I2C)
 *   - Rain sensor (digital)
 *   - Relay module → Irrigation valve
 *
 * Protocol: MQTT over WiFi
 * Topic format: farmguard/<NODE_ID>/<sensorType>
 */

#include <Arduino.h>
#include <WiFi.h>
#include <PubSubClient.h>
#include <DHT.h>
#include <Wire.h>
#include <BH1750.h>
#include <ArduinoJson.h>
#include "config.h"

// ── Pin Definitions ────────────────────────────────────────────────
#define DHT_PIN          4
#define DHT_TYPE         DHT22
#define SOIL_PIN         34   // ADC1 – Capacitive soil moisture
#define RAIN_PIN         35   // ADC1 – Rain sensor (analog)
#define RAIN_DIGITAL_PIN 26   // Digital rain detect
#define RELAY_PIN        27   // Irrigation relay (active LOW)
#define LED_STATUS       2    // Onboard LED

// ── Objects ────────────────────────────────────────────────────────
DHT       dht(DHT_PIN, DHT_TYPE);
BH1750    lightMeter;
WiFiClient espClient;
PubSubClient mqttClient(espClient);

// ── Timing ─────────────────────────────────────────────────────────
unsigned long lastPublish  = 0;
unsigned long lastReconnect= 0;

// ── WiFi ───────────────────────────────────────────────────────────
void connectWiFi() {
  Serial.printf("\n[WiFi] Connecting to %s", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  uint8_t attempts = 0;
  while (WiFi.status() != WL_CONNECTED && attempts < 30) {
    delay(500);
    Serial.print(".");
    attempts++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("\n[WiFi] IP: %s\n", WiFi.localIP().toString().c_str());
  } else {
    Serial.println("\n[WiFi] Failed – restarting");
    ESP.restart();
  }
}

// ── MQTT Callbacks ─────────────────────────────────────────────────
void onMqttMessage(char* topic, byte* payload, unsigned int len) {
  String msg;
  for (unsigned int i = 0; i < len; i++) msg += (char)payload[i];
  Serial.printf("[MQTT] ← %s : %s\n", topic, msg.c_str());

  StaticJsonDocument<128> doc;
  if (deserializeJson(doc, msg)) return;

  // Handle relay command from server
  String relay = doc["relay"].as<String>();
  if (relay == "ON") {
    digitalWrite(RELAY_PIN, LOW);   // Active LOW relay
    Serial.println("[RELAY] ON – irrigation started");
    digitalWrite(LED_STATUS, HIGH);
  } else if (relay == "OFF") {
    digitalWrite(RELAY_PIN, HIGH);
    Serial.println("[RELAY] OFF – irrigation stopped");
    digitalWrite(LED_STATUS, LOW);
  }
}

bool mqttConnect() {
  if (mqttClient.connected()) return true;

  Serial.print("[MQTT] Connecting...");
  String clientId = String("fg_") + NODE_ID + "_" + String(random(0xffff), HEX);

  bool ok = (strlen(MQTT_USERNAME) > 0)
    ? mqttClient.connect(clientId.c_str(), MQTT_USERNAME, MQTT_PASSWORD)
    : mqttClient.connect(clientId.c_str());

  if (ok) {
    Serial.println("OK");
    String cmdTopic = String("farmguard/") + NODE_ID + "/cmd";
    mqttClient.subscribe(cmdTopic.c_str(), 1);
    Serial.printf("[MQTT] Subscribed → %s\n", cmdTopic.c_str());
  } else {
    Serial.printf("FAIL (rc=%d)\n", mqttClient.state());
  }
  return ok;
}

// ── Publish Helper ─────────────────────────────────────────────────
void publish(const char* sensorType, float value, const char* unit, int rawADC = -1) {
  if (isnan(value) || isinf(value)) {
    Serial.printf("[SENSOR] %s: bad reading – skipped\n", sensorType);
    return;
  }

  StaticJsonDocument<192> doc;
  doc["value"]     = round(value * 10.0) / 10.0;
  doc["unit"]      = unit;
  doc["timestamp"] = millis();
  if (rawADC >= 0) doc["rawADC"] = rawADC;

  char payload[192];
  serializeJson(doc, payload);

  String topic = String("farmguard/") + NODE_ID + "/" + sensorType;
  bool ok = mqttClient.publish(topic.c_str(), payload, /*retained=*/false);
  Serial.printf("[MQTT] → %s : %s [%s]\n", topic.c_str(), payload, ok ? "OK" : "FAIL");
}

// ── Soil Moisture ──────────────────────────────────────────────────
// Capacitive sensor: ~3300 in air, ~1500 in saturated soil (calibrate!)
#define SOIL_AIR_VAL   3300
#define SOIL_WATER_VAL 1500

float readSoilMoisturePercent(int* rawOut) {
  int raw = analogRead(SOIL_PIN);
  if (rawOut) *rawOut = raw;
  float pct = map(raw, SOIL_AIR_VAL, SOIL_WATER_VAL, 0, 100);
  return constrain(pct, 0.0f, 100.0f);
}

// ── Setup ──────────────────────────────────────────────────────────
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\n[BOOT] FarmGuard-AIoT node starting...");
  Serial.printf("[BOOT] Node ID: %s\n", NODE_ID);

  pinMode(LED_STATUS, OUTPUT);
  pinMode(RELAY_PIN,  OUTPUT);
  digitalWrite(RELAY_PIN, HIGH);  // Relay OFF by default

  // I2C for BH1750
  Wire.begin(21, 22);
  if (lightMeter.begin(BH1750::CONTINUOUS_HIGH_RES_MODE)) {
    Serial.println("[BH1750] OK");
  } else {
    Serial.println("[BH1750] Not found – light readings skipped");
  }

  dht.begin();
  connectWiFi();

  mqttClient.setServer(MQTT_BROKER, MQTT_PORT);
  mqttClient.setCallback(onMqttMessage);
  mqttClient.setKeepAlive(30);
  mqttClient.setBufferSize(512);

  Serial.println("[BOOT] Ready.");
}

// ── Loop ───────────────────────────────────────────────────────────
void loop() {
  // Maintain WiFi
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[WiFi] Reconnecting...");
    connectWiFi();
  }

  // Maintain MQTT
  if (!mqttClient.connected()) {
    unsigned long now = millis();
    if (now - lastReconnect >= 5000) {
      lastReconnect = now;
      mqttConnect();
    }
  }
  mqttClient.loop();

  // Publish on interval
  unsigned long now = millis();
  if (now - lastPublish >= PUBLISH_INTERVAL_MS) {
    lastPublish = now;

    // DHT22
    float temp     = dht.readTemperature();
    float humidity = dht.readHumidity();
    publish("temperature", temp,     "°C");
    publish("humidity",    humidity, "%");

    // Soil moisture
    int rawADC;
    float soilPct = readSoilMoisturePercent(&rawADC);
    publish("soil_moisture", soilPct, "%", rawADC);

    // BH1750 light
    if (lightMeter.measurementReady()) {
      float lux = lightMeter.readLightLevel();
      publish("light", lux, "lux");
    }

    // Rain sensor
    float rainVoltage = analogRead(RAIN_PIN) * (3.3f / 4095.0f);
    float rainMM      = rainVoltage * 10.0f;   // Rough proxy – calibrate with gauge
    publish("rain", rainMM, "mm", analogRead(RAIN_PIN));

    Serial.println("── publish cycle complete ──");
  }
}

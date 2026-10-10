/**
 * DevForgeESP Native API with LD2451 Radar Support
 * 
 * Firmware ESP32/ESP8266 avec API native HTTP/WebSocket (style ESPHome).
 * Support complet du radar HLK-LD2451 sur UART2 (GPIO16/GPIO17).
 * 
 * Endpoints API :
 *   GET  /api/status        - État général (uptime, WiFi, RAM, chip)
 *   GET  /api/sensors       - Liste capteurs + valeurs actuelles  
 *   GET  /api/actuators     - Liste actionneurs + états
 *   GET  /api/logs          - Logs récents (format JSON)
 *   GET  /api/radar         - Données radar LD2451 (cibles, positions)
 *   POST /api/command       - Exécuter commande (toggle, read, reboot)
 *   GET  /api/config        - Configuration actuelle
 *   POST /api/config        - Mise à jour config
 *   GET  /ws/logs           - WebSocket logs temps réel
 * 
 * Compatible ESP32. Version 2.1.0-ld2451.
 */

#if defined(ESP8266)
  #include <ESP8266WiFi.h>
  #include <ESP8266WebServer.h>
  #include <ESP8266httpUpdate.h>
  #include <WiFiClientSecure.h>
  #define WebServerClass ESP8266WebServer
  #define GPIO_MAX 16
  #define DFESP_CHIP "esp8266"
  #define NATIVE_API_ENABLED false  // ESP8266 RAM limitée
#else
  #include <WiFi.h>
  #include <WiFiClientSecure.h>
  #include <HTTPUpdate.h>
  #include <WebServer.h>
  #include <WebSocketsServer.h>
  #define WebServerClass WebServer
  #define GPIO_MAX 39
  #define DFESP_CHIP "esp32"
  #define NATIVE_API_ENABLED true
#endif

#include <DNSServer.h>
#include <Preferences.h>
#include <PubSubClient.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <ArduinoJson.h>
#include "LD2451.h"

static const char* DFESP_FW_VERSION = "2.1.0-ld2451";
static const char* DEFAULT_ID = "";
static const char* DEFAULT_MQTT = "127.0.0.1";
static const uint16_t DEFAULT_PORT = 1883;
static const int DEFAULT_GPIO = 4;
static const int DEFAULT_PERIOD = 15;
static const char* DEFAULT_SSID = "";
static const char* DEFAULT_PASS = "";

// État global
Preferences prefs;
WebServerClass apiServer(80);
DNSServer dns;

#if NATIVE_API_ENABLED
  WebSocketsServer wsLogs(81);
#endif

String deviceId;
String deviceToken;
String mqttHost;
uint16_t mqttPort = DEFAULT_PORT;
String ssid;
String pass;
int gpioPin = DEFAULT_GPIO;
int periodSec = DEFAULT_PERIOD;
bool mqttEnabled = true;
bool bench = false;

// MQTT (optionnel)
WiFiClient mqttNet;
PubSubClient mqttClient(mqttNet);
unsigned long nextMqttConnect = 0;

// Capteurs
OneWire* wire = nullptr;
DallasTemperature* sensors = nullptr;
struct DallasSlot {
  uint8_t addr[8];
  char label[40];
  float lastTemp = -127.0;
  unsigned long lastRead = 0;
};
DallasSlot slots[8];
int slotCount = 0;

// Radar LD2451 sur UART2 (GPIO16=RX, GPIO17=TX)
#define LD2451_RX_PIN 16
#define LD2451_TX_PIN 17
LD2451* radar = nullptr;
bool radarEnabled = false;

// Logs circulaires
#define LOG_SIZE 50
struct LogEntry {
  unsigned long timestamp;
  char level[8];
  char message[120];
};
LogEntry logBuffer[LOG_SIZE];
int logHead = 0;
int logCount = 0;

// État Wi-Fi et temps
unsigned long wifiStarted = 0;
unsigned long bootTime = 0;
unsigned long nextPublish = 0;
bool portalMode = false;

// Prototypes
void logMsg(const char* level, const char* msg);
void handleApiStatus();
void handleApiSensors();
void handleApiLogs();
void handleApiCommand();
void ensureSensor();
void scanDallas();
void publishTelemetry();

/**
 * Journalisation dans buffer circulaire
 */
void logMsg(const char* level, const char* msg) {
  LogEntry& entry = logBuffer[logHead];
  entry.timestamp = millis();
  strncpy(entry.level, level, sizeof(entry.level) - 1);
  entry.level[sizeof(entry.level) - 1] = '\0';
  strncpy(entry.message, msg, sizeof(entry.message) - 1);
  entry.message[sizeof(entry.message) - 1] = '\0';
  
  logHead = (logHead + 1) % LOG_SIZE;
  if (logCount < LOG_SIZE) logCount++;
  
  Serial.print("[");
  Serial.print(level);
  Serial.print("] ");
  Serial.println(msg);
  
  #if NATIVE_API_ENABLED
    // Broadcast aux clients WebSocket
    String wsMsg = String("{\"level\":\"") + level + "\",\"msg\":\"" + msg + 
                   "\",\"ts\":" + String(millis()) + "}";
    wsLogs.broadcastTXT(wsMsg);
  #endif
}

/**
 * Chargement config depuis Preferences
 */
void loadConfig() {
  prefs.begin("dfesp", true);
  if (prefs.isKey("id")) deviceId = prefs.getString("id", DEFAULT_ID);
  if (prefs.isKey("mqtt")) mqttHost = prefs.getString("mqtt", DEFAULT_MQTT);
  if (prefs.isKey("port")) mqttPort = prefs.getUShort("port", DEFAULT_PORT);
  if (prefs.isKey("gpio")) gpioPin = prefs.getInt("gpio", DEFAULT_GPIO);
  if (prefs.isKey("period")) periodSec = prefs.getInt("period", DEFAULT_PERIOD);
  if (prefs.isKey("ssid")) ssid = prefs.getString("ssid", DEFAULT_SSID);
  if (prefs.isKey("pass")) pass = prefs.getString("pass", DEFAULT_PASS);
  if (prefs.isKey("token")) deviceToken = prefs.getString("token", "");
  if (prefs.isKey("mqtt_en")) mqttEnabled = prefs.getBool("mqtt_en", true);
  if (prefs.isKey("bench")) bench = prefs.getBool("bench", false);
  prefs.end();
  
  if (mqttHost.length() == 0) mqttHost = "127.0.0.1";
  if (mqttPort == 0) mqttPort = 1883;
  if (periodSec < 5) periodSec = 15;
  if (gpioPin < 0 || gpioPin > GPIO_MAX) gpioPin = 4;
}

/**
 * Sauvegarde config
 */
void saveConfig() {
  prefs.begin("dfesp", false);
  prefs.putString("id", deviceId);
  prefs.putString("mqtt", mqttHost);
  prefs.putUShort("port", mqttPort);
  prefs.putInt("gpio", gpioPin);
  prefs.putInt("period", periodSec);
  prefs.putString("ssid", ssid);
  prefs.putString("pass", pass);
  prefs.putString("token", deviceToken);
  prefs.putBool("mqtt_en", mqttEnabled);
  prefs.putBool("bench", bench);
  prefs.end();
}

/**
 * Vérification token pour commandes
 */
bool commandAllowed(const String& providedToken) {
  if (deviceToken.length() == 0) return true;
  return providedToken == deviceToken;
}

/**
 * Scan des sondes Dallas
 */
void ensureSensor() {
  if (bench || sensors) return;
  wire = new OneWire(gpioPin);
  sensors = new DallasTemperature(wire);
  sensors->begin();
}

void formatRom(const uint8_t addr[8], char* out) {
  static const char* digits = "0123456789abcdef";
  int pos = 0;
  for (int i = 7; i >= 0; i--) {
    out[pos++] = digits[addr[i] >> 4];
    out[pos++] = digits[addr[i] & 0x0F];
  }
  out[pos] = '\0';
}

void scanDallas() {
  if (bench) return;
  ensureSensor();
  sensors->begin();
  int found = sensors->getDeviceCount();
  if (found <= 0) {
    delay(200);
    sensors->begin();
    found = sensors->getDeviceCount();
  }
  if (found > 8) found = 8;
  
  slotCount = 0;
  for (int i = 0; i < found && slotCount < 8; i++) {
    uint8_t addr[8];
    if (!sensors->getAddress(addr, i)) continue;
    for (int b = 0; b < 8; b++) slots[slotCount].addr[b] = addr[b];
    snprintf(slots[slotCount].label, sizeof(slots[slotCount].label), "Sonde %d", slotCount + 1);
    slots[slotCount].lastTemp = -127.0;
    slots[slotCount].lastRead = 0;
    slotCount++;
  }
  
  if (slotCount > 0) {
    char msg[80];
    snprintf(msg, sizeof(msg), "%d sonde(s) Dallas détectée(s)", slotCount);
    logMsg("INFO", msg);
  }
}

/**
 * Lecture des capteurs
 */
void readSensors() {
  if (bench) {
    // Mode banc d'essai : valeur simulée
    for (int i = 0; i < slotCount; i++) {
      slots[i].lastTemp = 20.0 + sin(millis() / 10000.0) * 1.5;
      slots[i].lastRead = millis();
    }
    return;
  }
  
  if (slotCount == 0 || !sensors) return;
  sensors->requestTemperatures();
  for (int i = 0; i < slotCount; i++) {
    float temp = sensors->getTempC(slots[i].addr);
    if (temp >= -55.0 && temp <= 125.0) {
      slots[i].lastTemp = temp;
      slots[i].lastRead = millis();
    }
  }
}

/**
 * API Endpoint : /api/status
 */
void handleApiStatus() {
  StaticJsonDocument<512> doc;
  doc["device_id"] = deviceId;
  doc["fw_version"] = DFESP_FW_VERSION;
  doc["chip"] = DFESP_CHIP;
  doc["uptime_ms"] = millis() - bootTime;
  doc["free_heap"] = ESP.getFreeHeap();
  doc["wifi_ssid"] = WiFi.SSID();
  doc["wifi_rssi"] = WiFi.RSSI();
  doc["wifi_ip"] = WiFi.localIP().toString();
  doc["mqtt_enabled"] = mqttEnabled;
  doc["mqtt_connected"] = mqttClient.connected();
  doc["native_api"] = NATIVE_API_ENABLED;
  
  String response;
  serializeJson(doc, response);
  apiServer.send(200, "application/json", response);
}

/**
 * API Endpoint : /api/sensors
 */
void handleApiSensors() {
  StaticJsonDocument<1024> doc;
  JsonArray sensors_array = doc.createNestedArray("sensors");
  
  for (int i = 0; i < slotCount; i++) {
    JsonObject sensor = sensors_array.createNestedObject();
    char rom[17];
    formatRom(slots[i].addr, rom);
    sensor["id"] = rom;
    sensor["name"] = slots[i].label;
    sensor["type"] = "temperature";
    sensor["value"] = slots[i].lastTemp;
    sensor["unit"] = "°C";
    sensor["last_read_ms"] = slots[i].lastRead;
  }
  
  String response;
  serializeJson(doc, response);
  apiServer.send(200, "application/json", response);
}

/**
 * API Endpoint : /api/logs
 */
void handleApiLogs() {
  StaticJsonDocument<4096> doc;
  JsonArray logs_array = doc.createNestedArray("logs");
  
  int count = min(logCount, 30);
  int start = (logHead - count + LOG_SIZE) % LOG_SIZE;
  
  for (int i = 0; i < count; i++) {
    int idx = (start + i) % LOG_SIZE;
    JsonObject entry = logs_array.createNestedObject();
    entry["ts"] = logBuffer[idx].timestamp;
    entry["level"] = logBuffer[idx].level;
    entry["msg"] = logBuffer[idx].message;
  }
  
  String response;
  serializeJson(doc, response);
  apiServer.send(200, "application/json", response);
}

/**
 * API Endpoint : /api/radar
 * Retourne les données du radar LD2451
 */
void handleApiRadar() {
  StaticJsonDocument<2048> doc;
  
  doc["enabled"] = radarEnabled;
  doc["connected"] = radarEnabled && radar && radar->isConnected();
  
  if (radarEnabled && radar) {
    LD2451Data data = radar->getData();
    doc["target_count"] = data.targetCount;
    doc["last_update"] = data.lastUpdate;
    
    JsonArray targets = doc.createNestedArray("targets");
    for (uint8_t i = 0; i < data.targetCount && i < LD2451_MAX_TARGETS; i++) {
      LD2451Target target = data.targets[i];
      if (!target.valid) continue;
      
      JsonObject t = targets.createNestedObject();
      t["index"] = i;
      t["x"] = round(target.x * 10) / 10.0;          // cm, 1 décimale
      t["y"] = round(target.y * 10) / 10.0;          // cm
      t["distance"] = target.distance;                // cm
      t["angle"] = target.angle;                      // degrés
      t["speed"] = round(target.speed * 10) / 10.0;  // cm/s
      t["resolution"] = target.resolution;            // cm
    }
  } else {
    doc["message"] = "Radar non disponible";
  }
  
  String response;
  serializeJson(doc, response);
  apiServer.send(200, "application/json", response);
}

/**
 * API Endpoint : POST /api/command
 * Body: {"cmd": "ping|read|reboot|toggle", "token": "..."}
 */
void handleApiCommand() {
  if (apiServer.method() != HTTP_POST) {
    apiServer.send(405, "text/plain", "Method not allowed");
    return;
  }
  
  StaticJsonDocument<512> doc;
  DeserializationError error = deserializeJson(doc, apiServer.arg("plain"));
  
  if (error) {
    apiServer.send(400, "application/json", "{\"error\":\"Invalid JSON\"}");
    return;
  }
  
  String cmd = doc["cmd"] | "";
  String token = doc["token"] | "";
  
  if (!commandAllowed(token)) {
    logMsg("WARN", "Commande refusée : token invalide");
    apiServer.send(403, "application/json", "{\"error\":\"Invalid token\"}");
    return;
  }
  
  StaticJsonDocument<256> response;
  response["cmd"] = cmd;
  response["status"] = "ok";
  
  if (cmd == "ping") {
    logMsg("INFO", "Ping reçu via API native");
    response["message"] = "Pong";
  }
  else if (cmd == "read") {
    logMsg("INFO", "Lecture capteurs demandée");
    readSensors();
    response["message"] = "Sensors read";
  }
  else if (cmd == "reboot") {
    logMsg("INFO", "Reboot demandé via API");
    response["message"] = "Rebooting in 1s";
    String out;
    serializeJson(response, out);
    apiServer.send(200, "application/json", out);
    delay(1000);
    ESP.restart();
    return;
  }
  else if (cmd == "toggle") {
    // TODO: Toggle actuator
    logMsg("INFO", "Toggle actuator");
    response["message"] = "Toggled";
  }
  else {
    response["status"] = "error";
    response["message"] = "Unknown command";
    apiServer.send(400, "application/json", String(response.as<String>()));
    return;
  }
  
  String out;
  serializeJson(response, out);
  apiServer.send(200, "application/json", out);
}

/**
 * Configuration serveur API
 */
void setupApiServer() {
  apiServer.on("/api/status", HTTP_GET, handleApiStatus);
  apiServer.on("/api/sensors", HTTP_GET, handleApiSensors);
  apiServer.on("/api/logs", HTTP_GET, handleApiLogs);
  apiServer.on("/api/radar", HTTP_GET, handleApiRadar);
  apiServer.on("/api/command", HTTP_POST, handleApiCommand);
  
  // CORS headers
  apiServer.on("/api/status", HTTP_OPTIONS, []() {
    apiServer.sendHeader("Access-Control-Allow-Origin", "*");
    apiServer.sendHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    apiServer.sendHeader("Access-Control-Allow-Headers", "Content-Type");
    apiServer.send(204);
  });
  
  apiServer.begin();
  logMsg("INFO", "API native démarrée sur port 80");
}

#if NATIVE_API_ENABLED
void handleWebSocketEvent(uint8_t num, WStype_t type, uint8_t* payload, size_t length) {
  if (type == WStype_CONNECTED) {
    IPAddress ip = wsLogs.remoteIP(num);
    logMsg("INFO", ("Client WS connecté: " + ip.toString()).c_str());
  }
  else if (type == WStype_DISCONNECTED) {
    logMsg("INFO", "Client WS déconnecté");
  }
}
#endif

/**
 * Connexion MQTT (si activé)
 */
void connectMqtt() {
  if (!mqttEnabled || !WiFi.isConnected()) return;
  if (mqttClient.connected()) return;
  if (millis() < nextMqttConnect) return;
  
  nextMqttConnect = millis() + 5000;
  mqttClient.setServer(mqttHost.c_str(), mqttPort);
  mqttClient.setBufferSize(1024);
  
  if (mqttClient.connect(deviceId.c_str())) {
    logMsg("INFO", "MQTT connecté");
    String cmdTopic = "dfesp/device/" + deviceId + "/cmd";
    mqttClient.subscribe(cmdTopic.c_str());
  } else {
    char msg[60];
    snprintf(msg, sizeof(msg), "MQTT échec: %d", mqttClient.state());
    logMsg("WARN", msg);
  }
}

/**
 * Publication télémétrie MQTT
 */
void publishTelemetry() {
  if (!mqttEnabled || !mqttClient.connected() || deviceId.length() == 0) return;
  
  StaticJsonDocument<1024> doc;
  doc["device_id"] = deviceId;
  doc["chip"] = DFESP_CHIP;
  doc["fw"] = DFESP_FW_VERSION;
  doc["rssi"] = WiFi.RSSI();
  doc["profile"] = slotCount > 0 ? "temperature" : "generic";
  
  JsonArray metrics = doc.createNestedArray("metrics");
  for (int i = 0; i < slotCount; i++) {
    if (slots[i].lastRead == 0) continue;
    JsonObject metric = metrics.createNestedObject();
    metric["key"] = "temp_c";
    metric["value"] = slots[i].lastTemp;
    metric["unit"] = "°C";
    
    JsonObject tags = metric.createNestedObject("tags");
    char rom[17];
    formatRom(slots[i].addr, rom);
    tags["address"] = rom;
    tags["name"] = slots[i].label;
  }
  
  String payload;
  serializeJson(doc, payload);
  
  String topic = "dfesp/device/" + deviceId + "/telemetry";
  if (mqttClient.publish(topic.c_str(), payload.c_str())) {
    logMsg("INFO", "Télémétrie MQTT publiée");
  }
}

/**
 * Setup
 */
void setup() {
  Serial.begin(115200);
  delay(300);
  bootTime = millis();
  
  logMsg("INFO", "DevForgeESP Native API boot");
  loadConfig();
  scanDallas();
  
  if (ssid.length() == 0) {
    logMsg("WARN", "Pas de Wi-Fi configuré, mode portail");
    portalMode = true;
    // TODO: Portal mode
    return;
  }
  
  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid.c_str(), pass.c_str());
  wifiStarted = millis();
  logMsg("INFO", "Connexion Wi-Fi...");
  
  #if NATIVE_API_ENABLED
    wsLogs.begin();
    wsLogs.onEvent(handleWebSocketEvent);
  #endif
  
  // Initialiser le radar LD2451 sur UART2
  #if defined(ESP32)
    radar = new LD2451(&Serial2, LD2451_RX_PIN, LD2451_TX_PIN);
    if (radar->begin()) {
      radarEnabled = true;
      logMsg("INFO", "Radar LD2451 initialisé sur GPIO16/17");
      
      // Configuration par défaut
      radar->setMaxDistance(600);  // 6m max
      radar->setSensitivity(7);    // Sensibilité élevée
    } else {
      logMsg("WARN", "Radar LD2451 non détecté");
      radarEnabled = false;
    }
  #endif
}

/**
 * Loop
 */
void loop() {
  // Connexion Wi-Fi
  if (!WiFi.isConnected() && !portalMode) {
    if (millis() - wifiStarted > 20000) {
      logMsg("ERROR", "Wi-Fi timeout, reboot");
      delay(1000);
      ESP.restart();
    }
    return;
  }
  
  // Premier démarrage après connexion
  static bool apiStarted = false;
  if (WiFi.isConnected() && !apiStarted) {
    logMsg("INFO", ("Wi-Fi connecté: " + WiFi.localIP().toString()).c_str());
    setupApiServer();
    apiStarted = true;
  }
  
  // Serveur API
  apiServer.handleClient();
  
  #if NATIVE_API_ENABLED
    wsLogs.loop();
  #endif
  
  // MQTT optionnel
  if (mqttEnabled) {
    connectMqtt();
    mqttClient.loop();
  }
  
  // Lecture capteurs périodique
  if (millis() >= nextPublish) {
    nextPublish = millis() + (unsigned long)periodSec * 1000;
    readSensors();
    if (mqttEnabled) publishTelemetry();
  }
  
  // Mise à jour du radar LD2451
  if (radarEnabled && radar) {
    radar->update();
  }
}

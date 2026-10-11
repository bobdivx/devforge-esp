#if defined(ESP8266)
#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
#include <ESP8266httpUpdate.h>
#include <ESP8266HTTPClient.h>
#include <ESP8266mDNS.h>
#include <WiFiClientSecure.h>
#define PortalServer ESP8266WebServer
#define GPIO_MAX 16
#define DFESP_CHIP "esp8266"
static uint8_t dfespRandomByte() { return (uint8_t)RANDOM_REG32; }
#else
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPUpdate.h>
#include <HTTPClient.h>
#include <ESPmDNS.h>
#include <WebServer.h>
#define PortalServer WebServer
#define GPIO_MAX 39
#define DFESP_CHIP "esp32"
static uint8_t dfespRandomByte() { return (uint8_t)esp_random(); }
#endif
#include <DNSServer.h>
#if !defined(ESP8266)
#include <Preferences.h>
#endif
#include <PubSubClient.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#if !defined(ESP8266)
#include "LD2451.h"
#endif

// Nud DevForgeESP. Au premier demarrage sans Wi-Fi, la carte ouvre un reseau
// DFESP-xxxx : le telephone y saisit le Wi-Fi de l'etablissement.
// Une ligne serie "DFESP {json}" met a jour l'identifiant et les reglages.
// Les sondes Dallas sont cherchees sur le bus : chaque adresse s'annonce seule.
// OTA : commande MQTT dfesp/device/{id}/cmd {"cmd":"ota","url":"https://.../dfesp.bin"}
// ESP32 et ESP8266. Sur 8266, MQTT en clair (1883) : le WebSocket TLS ne tient pas en memoire.
// Bibliotheques : PubSubClient, OneWire, DallasTemperature. Serie 115200.

static const char* DFESP_FW_VERSION = "2.3.0-ld2451";
// Serveur DevForge : heartbeat HTTPS (IP, RSSI, version) authentifie par le jeton appareil.
static const char* DEFAULT_API = "https://devforge-esp.jeser.app";
static const unsigned long HEARTBEAT_MS = 60000UL;

static const char* DEFAULT_ID = "";
static const char* DEFAULT_MQTT = "127.0.0.1";
static const uint16_t DEFAULT_PORT = 1883;
static const int DEFAULT_GPIO = 4;
static const int DEFAULT_PERIOD = 15;
static const bool DEFAULT_BENCH = false;
static const char* DEFAULT_SSID = "";
static const char* DEFAULT_PASS = "";
static const char* DEFAULT_DALLAS = "";
static const char* DEFAULT_PROBE_NAME = "";
static const char* DEFAULT_PROBE_ZONE = "";

#define MAX_WIFI_NETWORKS 5
struct WifiNetwork {
  char ssid[65];
  char password[65];
  int priority;
};
WifiNetwork wifiNetworks[MAX_WIFI_NETWORKS];
int wifiNetworkCount = 0;

#if !defined(ESP8266)
Preferences prefs;
#endif
PortalServer portal(80);
DNSServer dns;
#if !defined(ESP8266)
class MqttTunnel : public Client {
 public:
  int connect(IPAddress, uint16_t) override { return 0; }
  int connect(const char* host, uint16_t port) override {
    stop();
    web = strcmp(host, "127.0.0.1") != 0 && strcmp(host, "localhost") != 0;
    if (!web) return plain.connect(host, port) ? 1 : 0;
    tls.setInsecure();
    tls.setTimeout(8);
    uint16_t dest = (port == 1883 || port == 443) ? 443 : port;
    if (!tls.connect(host, dest)) return 0;
    String req = String("GET / HTTP/1.1\r\nHost: ") + host;
    req += "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n";
    req += "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Protocol: mqtt\r\n";
    req += "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n";
    tls.print(req);
    String head;
    unsigned long start = millis();
    while (millis() - start < 6000) {
      while (tls.available()) {
        head += (char)tls.read();
        if (head.endsWith("\r\n\r\n")) {
          if (head.indexOf(" 101 ") < 0) {
            tls.stop();
            return 0;
          }
          return 1;
        }
        if (head.length() > 900) {
          tls.stop();
          return 0;
        }
      }
      delay(5);
    }
    tls.stop();
    return 0;
  }
  size_t write(uint8_t b) override { return write(&b, 1); }
  size_t write(const uint8_t* buffer, size_t size) override {
    if (!socketUp() || size == 0) return 0;
    if (!web) return plain.write(buffer, size);
    return sendFrame(0x2, buffer, size) ? size : 0;
  }
  int available() override {
    if (!web) return plain.available();
    fill();
    return (int)(msgLen - msgPos);
  }
  int read() override {
    if (available() <= 0) return -1;
    if (!web) return plain.read();
    return msg[msgPos++];
  }
  int read(uint8_t* buffer, size_t size) override {
    if (!web) return plain.read(buffer, size);
    size_t n = 0;
    while (n < size && available() > 0) buffer[n++] = (uint8_t)read();
    return (int)n;
  }
  int peek() override {
    if (available() <= 0) return -1;
    if (!web) return plain.peek();
    return msg[msgPos];
  }
  void flush() override {
    if (web) tls.flush();
    else plain.flush();
  }
  void stop() override {
    if (web) tls.stop();
    else plain.stop();
    web = false;
    rawLen = 0;
    msgLen = 0;
    msgPos = 0;
  }
  uint8_t connected() override { return socketUp(); }
  operator bool() override { return socketUp(); }
  bool usesWebSocket() const { return web; }

 private:
  WiFiClient plain;
  WiFiClientSecure tls;
  bool web = false;
  uint8_t raw[768];
  size_t rawLen = 0;
  uint8_t msg[512];
  size_t msgLen = 0;
  size_t msgPos = 0;

  bool socketUp() { return web ? tls.connected() : plain.connected(); }

  bool sendFrame(uint8_t opcode, const uint8_t* data, size_t size) {
    if (size > 1024) return false;
    uint8_t header[4];
    size_t hlen = 0;
    header[hlen++] = 0x80 | opcode;
    if (size < 126) header[hlen++] = 0x80 | (uint8_t)size;
    else {
      header[hlen++] = 0x80 | 126;
      header[hlen++] = (size >> 8) & 0xff;
      header[hlen++] = size & 0xff;
    }
    uint8_t mask[4];
    for (int i = 0; i < 4; i++) mask[i] = dfespRandomByte();
    if (tls.write(header, hlen) != hlen) return false;
    if (tls.write(mask, 4) != 4) return false;
    uint8_t masked[256];
    size_t offset = 0;
    while (offset < size) {
      size_t chunk = size - offset;
      if (chunk > sizeof(masked)) chunk = sizeof(masked);
      for (size_t i = 0; i < chunk; i++) masked[i] = data[offset + i] ^ mask[(offset + i) & 3];
      if (tls.write(masked, chunk) != chunk) return false;
      offset += chunk;
    }
    return true;
  }

  void fill() {
    while (tls.available() && rawLen < sizeof(raw)) raw[rawLen++] = (uint8_t)tls.read();
    while (rawLen >= 2) {
      size_t header = 2;
      size_t len = raw[1] & 0x7f;
      if (len == 126) {
        if (rawLen < 4) return;
        len = ((size_t)raw[2] << 8) | raw[3];
        header = 4;
      } else if (len == 127) {
        stop();
        return;
      }
      bool masked = raw[1] & 0x80;
      size_t maskAt = header;
      if (masked) header += 4;
      if (len > 400) {
        stop();
        return;
      }
      if (rawLen < header + len) return;
      uint8_t mask[4] = {0, 0, 0, 0};
      if (masked) memcpy(mask, raw + maskAt, 4);
      uint8_t opcode = raw[0] & 0x0f;
      uint8_t payload[400];
      for (size_t i = 0; i < len; i++) payload[i] = raw[header + i] ^ (masked ? mask[i & 3] : 0);
      memmove(raw, raw + header + len, rawLen - (header + len));
      rawLen -= header + len;
      if (opcode == 0x8) {
        stop();
        return;
      }
      if (opcode == 0x9) {
        sendFrame(0xA, payload, len);
        continue;
      }
      if (opcode != 0x0 && opcode != 0x1 && opcode != 0x2) continue;
      if (msgPos > 0) {
        memmove(msg, msg + msgPos, msgLen - msgPos);
        msgLen -= msgPos;
        msgPos = 0;
      }
      if (msgLen + len > sizeof(msg)) {
        stop();
        return;
      }
      memcpy(msg + msgLen, payload, len);
      msgLen += len;
    }
  }
};

#endif
#if defined(ESP8266)
WiFiClient net;
static bool mqttUsesWebSocket() { return false; }
#else
MqttTunnel net;
static bool mqttUsesWebSocket() { return net.usesWebSocket(); }
#endif
PubSubClient mqttClient(net);
OneWire* wire = nullptr;
DallasTemperature* sensors = nullptr;

String deviceId;
String mqttHost;
String ssid;
String pass;
String dallasList;
String probeName;
String probeZone;
String deviceToken;
String apiBase;
String pendingOtaUrl;
unsigned long nextHeartbeat = 0;
bool mdnsOn = false;

bool jsonString(const String& json, const char* key, String& out);

struct DallasSlot {
  uint8_t addr[8];
  char label[40];
};
DallasSlot slots[8];
DallasSlot labelSlots[8];
int slotCount = 0;
int labelCount = 0;
char announced[8][17];
int announcedCount = -1;
void fillDallas();
void ensureSensor();
void scanDallas();
uint16_t mqttPort = DEFAULT_PORT;
int gpioPin = DEFAULT_GPIO;
int periodSec = DEFAULT_PERIOD;
bool bench = DEFAULT_BENCH;
bool portalOn = false;
bool stationHttp = false;
struct RadarDot { bool on; float x; float y; float dist; float speed; };
static RadarDot radarDots[5];
static int radarDotCount = 0;
static char radarModel[8] = "?";
unsigned long rebootAt = 0;
unsigned long wifiStarted = 0;
unsigned long nextPublish = 0;
unsigned long nextMqtt = 0;
unsigned long nextScan = 0;
String serialLine;

String portalSsid() {
  String name = deviceId.length() ? deviceId : String("dfesp-setup");
  name.replace(' ', '-');
  if (name.length() > 32) name = name.substring(0, 32);
  return name;
}

String esc(const String& in) {
  String out;
  for (unsigned i = 0; i < in.length(); i++) {
    char c = in[i];
    if (c == '&') out += "&amp;";
    else if (c == '<') out += "&lt;";
    else if (c == '>') out += "&gt;";
    else if (c == '"') out += "&quot;";
    else out += c;
  }
  return out;
}

void loadConfig() {
  deviceId = DEFAULT_ID;
  mqttHost = DEFAULT_MQTT;
  mqttPort = DEFAULT_PORT;
  gpioPin = DEFAULT_GPIO;
  periodSec = DEFAULT_PERIOD;
  bench = DEFAULT_BENCH;
  ssid = DEFAULT_SSID;
  pass = DEFAULT_PASS;
  dallasList = DEFAULT_DALLAS;
  probeName = DEFAULT_PROBE_NAME;
  probeZone = DEFAULT_PROBE_ZONE;
  apiBase = DEFAULT_API;
#if !defined(ESP8266)
  prefs.begin("dfesp", true);
  if (prefs.isKey("api")) apiBase = prefs.getString("api", apiBase);
  if (prefs.isKey("id")) deviceId = prefs.getString("id", deviceId);
  if (prefs.isKey("mqtt")) mqttHost = prefs.getString("mqtt", mqttHost);
  if (prefs.isKey("port")) mqttPort = prefs.getUShort("port", mqttPort);
  if (prefs.isKey("gpio")) gpioPin = prefs.getInt("gpio", gpioPin);
  if (prefs.isKey("period")) periodSec = prefs.getInt("period", periodSec);
  if (prefs.isKey("bench")) bench = prefs.getBool("bench", bench);
  if (prefs.isKey("ssid")) ssid = prefs.getString("ssid", ssid);
  if (prefs.isKey("pass")) pass = prefs.getString("pass", pass);
  if (prefs.isKey("dallas")) dallasList = prefs.getString("dallas", dallasList);
  if (prefs.isKey("pname")) probeName = prefs.getString("pname", probeName);
  if (prefs.isKey("pzone")) probeZone = prefs.getString("pzone", probeZone);
  if (prefs.isKey("token")) deviceToken = prefs.getString("token", deviceToken);
  prefs.end();
#endif
  fillDallas();
  if (mqttHost.length() == 0) mqttHost = "127.0.0.1";
  if (mqttPort == 0) mqttPort = 1883;
  if (periodSec < 5) periodSec = 15;
  if (gpioPin < 0 || gpioPin > GPIO_MAX) gpioPin = 4;
}

void saveConfig() {
#if !defined(ESP8266)
  prefs.begin("dfesp", false);
  prefs.putString("id", deviceId);
  prefs.putString("mqtt", mqttHost);
  prefs.putUShort("port", mqttPort);
  prefs.putInt("gpio", gpioPin);
  prefs.putInt("period", periodSec);
  prefs.putBool("bench", bench);
  prefs.putString("ssid", ssid);
  prefs.putString("pass", pass);
  prefs.putString("dallas", dallasList);
  prefs.putString("pname", probeName);
  prefs.putString("pzone", probeZone);
  prefs.putString("token", deviceToken);
  prefs.putString("api", apiBase);
  prefs.end();
#endif
}

void clipField(String& value, size_t maxLen) {
  value.trim();
  if (value.length() > maxLen) value = value.substring(0, maxLen);
}

bool commandAllowed(const String& body) {
  if (!deviceToken.length()) return true;
  String given;
  if (!jsonString(body, "token", given)) return false;
  return given == deviceToken;
}

void publishTemp();
void scheduleReboot();

void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  (void)topic;
  String body;
  body.reserve(length + 1);
  for (unsigned i = 0; i < length; i++) body += (char)payload[i];
  body.trim();
  if (!commandAllowed(body)) {
    Serial.println("cmd refusee");
    return;
  }
  String cmd;
  jsonString(body, "cmd", cmd);
  if (cmd == "reboot") {
    Serial.println("reboot demande");
    scheduleReboot();
    return;
  }
  if (cmd == "ping" || cmd == "read") {
    Serial.println("lecture demandee");
    publishTemp();
    return;
  }
  if (cmd == "on" || cmd == "off") {
    Serial.println(cmd);
    return;
  }
  if (cmd == "radarconfig") {
#if !defined(ESP8266)
    Serial.println("radarconfig demande");
    String profile;
    jsonString(body, "profile", profile);
    if (profile == "human_presence") {
      radarSetPresenceProfile();
    }
#endif
    return;
  }
  if (cmd == "pair") {
    // Jeton + URL serveur pour le heartbeat (envoyes par DevForge si aucun heartbeat recu).
    String token, api;
    bool changed = false;
    if (jsonString(body, "device_token", token) && token.length() >= 16 && token.length() <= 64 && token != deviceToken) {
      deviceToken = token;
      changed = true;
    }
    if (jsonString(body, "api", api) && (api.startsWith("https://") || api.startsWith("http://"))) {
      while (api.endsWith("/")) api.remove(api.length() - 1);
      clipField(api, 120);
      if (api != apiBase) {
        apiBase = api;
        changed = true;
      }
    }
    if (changed) saveConfig();
    nextHeartbeat = millis() + 1000UL;
    Serial.println("pair ok");
    return;
  }
  if (body.indexOf("\"ota\"") < 0 && body.indexOf("ota") < 0 && cmd != "ota") return;
  String url;
  if (!jsonString(body, "url", url) || !url.length()) return;
  if (!(url.startsWith("http://") || url.startsWith("https://"))) return;
  clipField(url, 240);
  pendingOtaUrl = url;
  Serial.print("OTA programmee ");
  Serial.println(url);
}

bool runOtaUpdate(const String& url) {
  Serial.print("OTA debut ");
  Serial.println(url);
  bool secure = url.startsWith("https://");
#if defined(ESP8266)
  ESPhttpUpdate.rebootOnUpdate(true);
  t_httpUpdate_return ret;
  if (secure) {
    WiFiClientSecure client;
    client.setInsecure();
    client.setTimeout(15000);
    ret = ESPhttpUpdate.update(client, url);
  } else {
    WiFiClient client;
    ret = ESPhttpUpdate.update(client, url);
  }
  if (ret == HTTP_UPDATE_OK) {
    Serial.println("OTA OK");
    return true;
  }
  Serial.printf("OTA echec %d %s\n", (int)ret, ESPhttpUpdate.getLastErrorString().c_str());
  return false;
#else
  httpUpdate.rebootOnUpdate(true);
  t_httpUpdate_return ret;
  if (secure) {
    WiFiClientSecure client;
    client.setInsecure();
    client.setTimeout(15000);
    ret = httpUpdate.update(client, url);
  } else {
    WiFiClient client;
    ret = httpUpdate.update(client, url);
  }
  if (ret == HTTP_UPDATE_OK) {
    Serial.println("OTA OK");
    return true;
  }
  Serial.printf("OTA echec %d %s\n", (int)ret, httpUpdate.getLastErrorString().c_str());
  return false;
#endif
}

void serviceOta() {
  if (!pendingOtaUrl.length()) return;
  if (WiFi.status() != WL_CONNECTED) return;
  String url = pendingOtaUrl;
  pendingOtaUrl = "";
  runOtaUpdate(url);
}

void jsonEscape(const String& in, char* out, size_t outSize) {
  size_t n = 0;
  for (unsigned i = 0; i < in.length() && n + 1 < outSize; i++) {
    char c = in[i];
    if (c == '"' || c == '\\' || c < 32) continue;
    out[n++] = c;
  }
  out[n] = 0;
}

uint8_t hexNibble(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return 255;
}

bool parseRom(const String& raw, uint8_t addr[8]) {
  String hex;
  for (unsigned i = 0; i < raw.length(); i++) {
    char c = raw[i];
    if (hexNibble(c) < 16) hex += c;
  }
  if (hex.length() != 16) return false;
  for (int i = 0; i < 8; i++) {
    int pos = (7 - i) * 2;
    uint8_t hi = hexNibble(hex[pos]);
    uint8_t lo = hexNibble(hex[pos + 1]);
    if (hi > 15 || lo > 15) return false;
    addr[i] = (hi << 4) | lo;
  }
  return true;
}

void fillDallas() {
  slotCount = 0;
  int start = 0;
  while (start <= (int)dallasList.length() && slotCount < 8) {
    int semi = dallasList.indexOf(';', start);
    if (semi < 0) semi = dallasList.length();
    String part = dallasList.substring(start, semi);
    start = semi + 1;
    part.trim();
    if (!part.length()) {
      if (start > (int)dallasList.length()) break;
      continue;
    }
    int bar = part.indexOf('|');
    String hex = bar < 0 ? part : part.substring(0, bar);
    String label = bar < 0 ? String("Dallas") : part.substring(bar + 1);
    hex.trim();
    label.trim();
    if (!label.length()) label = "Dallas";
    if (!parseRom(hex, slots[slotCount].addr)) continue;
    label.toCharArray(slots[slotCount].label, sizeof(slots[slotCount].label));
    slotCount++;
  }
  labelCount = slotCount;
  for (int i = 0; i < slotCount; i++) labelSlots[i] = slots[i];
}

void formatRom(const uint8_t addr[8], char* out) {
  static const char* digits = "0123456789abcdef";
  int pos = 0;
  for (int i = 7; i >= 0; i--) {
    out[pos++] = digits[addr[i] >> 4];
    out[pos++] = digits[addr[i] & 0x0F];
  }
  out[pos] = 0;
}

void scheduleReboot() {
  if (rebootAt == 0) rebootAt = millis() + 500;
}

bool jsonString(const String& json, const char* key, String& out) {
  String pat = String("\"") + key + "\"";
  int keyAt = json.indexOf(pat);
  if (keyAt < 0) return false;
  int i = json.indexOf(':', keyAt + pat.length());
  if (i < 0) return false;
  i++;
  while (i < (int)json.length() && json[i] == ' ') i++;
  if (i >= (int)json.length()) return false;
  if (json[i] == '"') {
    i++;
    out = "";
    while (i < (int)json.length() && json[i] != '"') {
      if (json[i] == '\\' && i + 1 < (int)json.length()) {
        char n = json[i + 1];
        if (n == 'n') out += '\n';
        else if (n == 'r') out += '\r';
        else out += n;
        i += 2;
        continue;
      }
      out += json[i++];
    }
    return true;
  }
  int end = i;
  while (end < (int)json.length() && json[end] != ',' && json[end] != '}' && json[end] != ' ') end++;
  out = json.substring(i, end);
  return true;
}

bool applyJson(const String& json) {
  String value;
  if (jsonString(json, "id", value) && value.length()) deviceId = value;
  if (jsonString(json, "device_id", value) && value.length()) deviceId = value;
  if (jsonString(json, "device_token", value) && value.length()) deviceToken = value;
  if ((jsonString(json, "api", value) || jsonString(json, "api_url", value)) &&
      (value.startsWith("https://") || value.startsWith("http://"))) {
    while (value.endsWith("/")) value.remove(value.length() - 1);
    clipField(value, 120);
    apiBase = value;
  }
  if (jsonString(json, "mqtt", value) && value.length()) mqttHost = value;
  if (jsonString(json, "mqtt_host", value) && value.length()) mqttHost = value;
  if (jsonString(json, "port", value) && value.toInt() > 0) mqttPort = (uint16_t)value.toInt();
  if (jsonString(json, "mqtt_port", value) && value.toInt() > 0) mqttPort = (uint16_t)value.toInt();
  if (jsonString(json, "gpio", value)) {
    int pin = value.toInt();
    if (pin >= 0 && pin <= GPIO_MAX) gpioPin = pin;
  }
  if (jsonString(json, "period", value) && value.toInt() >= 5) periodSec = value.toInt();
  if (jsonString(json, "bench", value)) bench = value == "true" || value == "1";
  // Ne pas craser un Wi?Fi / nom dj saisis sur le portail avec des champs vides.
  if (jsonString(json, "ssid", value) && value.length()) ssid = value;
  if (jsonString(json, "pass", value) && value.length()) pass = value;
  if (jsonString(json, "dallas", value)) dallasList = value;
  if (jsonString(json, "probe_name", value) && value.length()) {
    probeName = value;
    clipField(probeName, 40);
  }
  if (jsonString(json, "zone", value) && value.length()) {
    probeZone = value;
    clipField(probeZone, 40);
  }
  fillDallas();
  return deviceId.length() > 0 && mqttHost.length() > 0;
}

void serviceSerial() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n') {
      serialLine.trim();
      if (serialLine.startsWith("DFESP ")) {
        String body = serialLine.substring(6);
        body.trim();
        if (body == "status" || body == "STATUS") {
          Serial.print("DFESP STATE {\"id\":\"");
          Serial.print(deviceId);
          Serial.print("\",\"fw\":\"");
          Serial.print(DFESP_FW_VERSION);
          Serial.print("\",\"ssid\":\"");
          Serial.print(ssid);
          Serial.print("\",\"mqtt\":\"");
          Serial.print(mqttHost);
          Serial.print("\",\"wifi\":");
          Serial.print(WiFi.status() == WL_CONNECTED ? 1 : 0);
          Serial.print(",\"ip\":\"");
          Serial.print(WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : String(""));
          Serial.println("\"}");
        } else if (applyJson(body)) {
          saveConfig();
          Serial.println("DFESP OK");
          scheduleReboot();
        } else {
          Serial.println("DFESP ERR");
        }
      }
      serialLine = "";
    } else if (c != '\r' && serialLine.length() < 1024) {
      serialLine += c;
    }
  }
  if (rebootAt != 0 && millis() >= rebootAt) ESP.restart();
}

bool tryConnectMultiWifi() {
  if (wifiNetworkCount == 0) {
    if (ssid.length() > 0) {
      WiFi.begin(ssid.c_str(), pass.c_str());
      unsigned long start = millis();
      while (WiFi.status() != WL_CONNECTED && millis() - start < 15000) {
        delay(100);
      }
      return WiFi.status() == WL_CONNECTED;
    }
    return false;
  }
  
  for (int i = 0; i < wifiNetworkCount; i++) {
    Serial.print("Essai Wi-Fi [");
    Serial.print(i + 1);
    Serial.print("/");
    Serial.print(wifiNetworkCount);
    Serial.print("] : ");
    Serial.println(wifiNetworks[i].ssid);
    
    WiFi.begin(wifiNetworks[i].ssid, wifiNetworks[i].password);
    unsigned long start = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - start < 10000) {
      delay(100);
    }
    
    if (WiFi.status() == WL_CONNECTED) {
      Serial.print("✓ Connecté : ");
      Serial.println(wifiNetworks[i].ssid);
      ssid = String(wifiNetworks[i].ssid);
      pass = String(wifiNetworks[i].password);
      return true;
    }
    
    Serial.println("✗ Échec");
  }
  
  Serial.println("Aucun réseau disponible → portail captif");
  return false;
}

void handleWifiScan() {
  int n = WiFi.scanNetworks();
  String json = "[";
  for (int i = 0; i < n; i++) {
    if (i > 0) json += ",";
    json += "{\"ssid\":\"";
    json += WiFi.SSID(i);
    json += "\",\"rssi\":";
    json += String(WiFi.RSSI(i));
    json += ",\"secure\":";
    json += String(WiFi.encryptionType(i) != 
#ifdef ESP32
      WIFI_AUTH_OPEN
#else
      AUTH_OPEN
#endif
      ? "true" : "false");
    json += "}";
  }
  json += "]";
  portal.send(200, "application/json; charset=utf-8", json);
}

void handleConnect() {
  if (!portal.hasArg("ssid")) {
    portal.send(400, "application/json; charset=utf-8", "{\"ok\":false,\"error\":\"SSID manquant\"}");
    return;
  }
  String targetSsid = portal.arg("ssid");
  String targetPass = portal.hasArg("pass") ? portal.arg("pass") : "";
  probeName = portal.hasArg("name") ? portal.arg("name") : probeName;
  probeZone = portal.hasArg("place") ? portal.arg("place") : probeZone;
  clipField(probeName, 40);
  clipField(probeZone, 40);
  
  WiFi.mode(WIFI_STA);
  WiFi.begin(targetSsid.c_str(), targetPass.c_str());
  
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 15000) {
    delay(100);
  }
  
  if (WiFi.status() == WL_CONNECTED) {
    ssid = targetSsid;
    pass = targetPass;
    saveConfig();
    String json = "{\"ok\":true,\"ip\":\"";
    json += WiFi.localIP().toString();
    json += "\"}";
    portal.send(200, "application/json; charset=utf-8", json);
    scheduleReboot();
  } else {
    String error = "Connexion échouée";
    if (WiFi.status() == WL_NO_SSID_AVAIL) error = "Réseau introuvable";
    else if (WiFi.status() == WL_CONNECT_FAILED) error = "Mauvais mot de passe";
    String json = "{\"ok\":false,\"error\":\"";
    json += error;
    json += "\"}";
    portal.send(200, "application/json; charset=utf-8", json);
    WiFi.mode(WIFI_AP);
    WiFi.softAP(portalSsid().c_str());
  }
}

String pageHtml() {
  String html = F("<!doctype html><html lang=fr><head><meta charset=utf-8>");
  html += F("<meta name=viewport content=\"width=device-width,initial-scale=1,viewport-fit=cover\">");
  html += F("<title>Configuration DevForgeESP</title><style>");
  html += F(":root{--ink:#0f172a;--line:#d5dee8;--teal:#0d6e63;--soft:#d9f3ee;--card:#fff;--bg:#eef3f7}");
  html += F("*{box-sizing:border-box;margin:0}body{min-height:100dvh;font:16px/1.4 system-ui,sans-serif;");
  html += F("color:var(--ink);background:radial-gradient(900px 420px at 10% -10%,rgba(13,110,99,.14),transparent),var(--bg);padding:1rem}");
  html += F(".w{max-width:28rem;margin:0 auto}.t{font-size:1.8rem;font-weight:800;margin-bottom:.25rem}");
  html += F(".s{margin-bottom:1rem;color:#475569;font-size:.9rem}");
  html += F(".c{background:var(--card);border:1px solid var(--line);border-radius:1.2rem;padding:1.2rem;margin-bottom:1rem;");
  html += F("box-shadow:0 10px 30px rgba(15,23,42,.06)}h2{font-size:1.1rem;font-weight:700;margin-bottom:.85rem}");
  html += F("label{display:block;font-size:.85rem;font-weight:600;margin:.75rem 0 .35rem}");
  html += F("input{width:100%;min-height:2.75rem;border:1px solid var(--line);border-radius:.875rem;padding:.65rem .85rem;");
  html += F("font-size:1rem;background:#fff}input:focus{outline:2px solid rgba(13,110,99,.35);border-color:var(--teal)}");
  html += F("button{width:100%;min-height:2.75rem;border:0;border-radius:.875rem;background:var(--teal);");
  html += F("color:#ecfdf8;font-size:1rem;font-weight:700;cursor:pointer;margin-top:.85rem}");
  html += F("button:disabled{opacity:.5}.g{background:#f1f5f9;color:var(--ink);font-weight:600}");
  html += F(".n{display:flex;align-items:center;gap:.65rem;padding:.7rem .85rem;border:1px solid var(--line);");
  html += F("border-radius:.875rem;cursor:pointer;margin-bottom:.5rem;background:#fff}");
  html += F(".n:hover,.n.a{border-color:var(--teal);background:var(--soft)}");
  html += F(".si{font-size:1.2rem}.lo{font-size:.95rem;color:#64748b}.na{flex:1;font-weight:600;font-size:.95rem}");
  html += F(".rs{font-size:.8rem;color:#64748b}.pw{display:flex;gap:.5rem}.pw input{flex:1}.pw button{width:auto;padding:0 1rem}");
  html += F(".st{padding:.75rem;border-radius:.875rem;margin-top:.85rem;font-size:.88rem;text-align:center}");
  html += F(".st.i{background:#dbeafe;color:#1e40af}.st.o{background:#dcfce7;color:#15803d}.st.e{background:#fee2e2;color:#b91c1c}");
  html += F(".h{margin-top:.75rem;font-size:.8rem;color:#64748b;line-height:1.4}");
  html += F(".sp{display:inline-block;width:1rem;height:1rem;border:2px solid #fff;border-top-color:transparent;");
  html += F("border-radius:50%;animation:s .6s linear infinite}@keyframes s{to{transform:rotate(360deg)}}");
  html += F("</style></head><body><div class=w><p class=t>DevForgeESP</p>");
  html += F("<p class=s>Connectez cette sonde au Wi-Fi pour la piloter depuis DevForge ESP.</p>");
  
  html += F("<div class=c><h2>Réseaux Wi-Fi</h2><div id=nets></div>");
  html += F("<button onclick=scan()>⟳ Rafraîchir</button>");
  html += F("<label style=\"margin-top:1rem\">Réseau caché</label>");
  html += F("<input id=man placeholder=\"Nom du réseau\" maxlength=64></div>");
  
  html += F("<div class=c><h2>Configuration</h2>");
  html += F("<label>Nom de la sonde</label>");
  html += F("<input id=nom maxlength=40 placeholder=\"Chambre froide\" value=\"");
  html += esc(probeName);
  html += F("\"><label>Emplacement</label>");
  html += F("<input id=lieu maxlength=40 placeholder=\"Cuisine — Réserve\" value=\"");
  html += esc(probeZone);
  html += F("\"><label>Mot de passe Wi-Fi</label>");
  html += F("<div class=pw><input id=pw type=password maxlength=64 placeholder=\"Mot de passe\">");
  html += F("<button type=button class=g onclick=\"let p=document.getElementById('pw');");
  html += F("p.type=p.type=='password'?'text':'password';this.textContent=p.type=='password'?'Voir':'✓'\">Voir</button></div>");
  html += F("<button onclick=conn()>Se connecter</button><div id=st></div>");
  html += F("<p class=h>ID <b>");
  html += deviceId.length() ? esc(deviceId) : String("attribué au premier flash");
  html += F("</b> · <a href=/diag style=\"color:var(--teal)\">Diagnostic Dallas</a></p></div>");
  
  html += F("<script>let sel='';function net(s,r,sec){let d=document.createElement('div');d.className='n';");
  html += F("d.onclick=()=>{document.querySelectorAll('.n').forEach(n=>n.classList.remove('a'));");
  html += F("d.classList.add('a');sel=s;document.getElementById('man').value=s};");
  html += F("let sig=r>-50?'▂▄▆█':r>-60?'▂▄▆☐':r>-70?'▂▄☐☐':'▂☐☐☐';");
  html += F("d.innerHTML='<span class=si>'+sig+'</span><span class=na>'+s+'</span>'+");
  html += F("'<span class=rs>'+r+' dBm</span>'+(sec?'<span class=lo>🔒</span>':'');return d}");
  html += F("function scan(){let c=document.getElementById('nets');c.innerHTML='<p style=\"text-align:center;color:#64748b\">Scan…</p>';");
  html += F("fetch('/api/scan').then(r=>r.json()).then(list=>{c.innerHTML='';");
  html += F("list.sort((a,b)=>b.rssi-a.rssi).forEach(w=>c.appendChild(net(w.ssid,w.rssi,w.secure)))})}");
  html += F("function conn(){let s=document.getElementById('man').value||sel,p=document.getElementById('pw').value,");
  html += F("n=document.getElementById('nom').value,l=document.getElementById('lieu').value,st=document.getElementById('st');");
  html += F("if(!s){st.className='st e';st.textContent='Choisissez un réseau';return}");
  html += F("st.className='st i';st.innerHTML='<span class=sp></span> Connexion…';");
  html += F("fetch('/connect',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},");
  html += F("body:'ssid='+encodeURIComponent(s)+'&pass='+encodeURIComponent(p)+'&name='+encodeURIComponent(n)+'&place='+encodeURIComponent(l)})");
  html += F(".then(r=>r.json()).then(d=>{if(d.ok){st.className='st o';");
  html += F("st.innerHTML='✓ Connecté ! IP '+d.ip+'<br><a href=\"https://devforge-esp.jeser.app/flotte\" style=\"color:#15803d;font-weight:700\">→ Ouvrir la console</a>'}");
  html += F("else{st.className='st e';st.textContent='✗ '+d.error}}).catch(()=>{st.className='st e';st.textContent='Erreur réseau'})}");
  html += F("scan();</script></div></body></html>");
  return html;
}


String diagHtml() {
  scanDallas();
  float temps[8];
  for (int i = 0; i < 8; i++) temps[i] = -127.0f;
  if (!bench && sensors && slotCount > 0) {
    sensors->requestTemperatures();
    delay(800);
    for (int i = 0; i < slotCount; i++) temps[i] = sensors->getTempC(slots[i].addr);
  }

  String html = F("<!doctype html><html lang=fr><head><meta charset=utf-8>");
  html += F("<meta name=viewport content=\"width=device-width,initial-scale=1,viewport-fit=cover\">");
  html += F("<title>Diagnostic DevForgeESP</title><style>");
  html += F(":root{--ink:#0f172a;--mist:#eef3f7;--line:#d5dee8;--teal:#0d6e63;--teal-soft:#d9f3ee;--card:#fff}");
  html += F("*{box-sizing:border-box}body{margin:0;min-height:100dvh;font-family:system-ui,sans-serif;color:var(--ink);");
  html += F("background:radial-gradient(900px 420px at 10% -10%,rgba(13,110,99,.14),transparent 55%),var(--mist)}");
  html += F(".wrap{max-width:26rem;margin:0 auto;padding:1.25rem 1rem 2.5rem}");
  html += F(".brand{font-size:1.7rem;font-weight:800;margin:0 0 .25rem}.lead{margin:0 0 1rem;color:#475569;font-size:.95rem}");
  html += F(".card{background:var(--card);border:1px solid var(--line);border-radius:1.25rem;padding:1.15rem;");
  html += F("box-shadow:0 10px 30px rgba(15,23,42,.06)}");
  html += F(".row{display:flex;justify-content:space-between;gap:.75rem;padding:.55rem 0;border-bottom:1px solid var(--line);font-size:.9rem}");
  html += F(".row:last-child{border-bottom:0}.k{color:#64748b}.v{font-weight:600;text-align:right}");
  html += F(".ok{color:#15803d}.warn{color:#b45309}.bad{color:#b91c1c}");
  html += F(".btn{display:block;width:100%;margin-top:.85rem;min-height:2.85rem;border-radius:.875rem;text-align:center;");
  html += F("line-height:2.85rem;text-decoration:none;font-weight:700;background:var(--teal);color:#ecfdf8}");
  html += F(".btn-ghost{background:transparent;color:var(--teal);border:1px solid var(--teal)}");
  html += F("ul{margin:.4rem 0 0;padding-left:1.1rem;font-size:.9rem;color:#334155}</style></head><body><div class=wrap>");
  html += F("<p class=brand>Diagnostic</p><p class=lead>Contrle rapide de la carte et des sondes Dallas.</p><div class=card>");

  html += F("<div class=row><span class=k>Puce</span><span class=v>");
  html += F(DFESP_CHIP);
  html += F("</span></div>");
  html += F("<div class=row><span class=k>Firmware</span><span class=v>");
  html += DFESP_FW_VERSION;
  html += F("</span></div>");
  html += F("<div class=row><span class=k>Identifiant</span><span class=\"v ");
  html += deviceId.length() ? F("ok") : F("warn");
  html += F("\">");
  html += deviceId.length() ? esc(deviceId) : String("absent");
  html += F("</span></div>");
  html += F("<div class=row><span class=k>Broche data</span><span class=v>GPIO ");
  html += String(gpioPin);
  html += F("</span></div>");
  html += F("<div class=row><span class=k>Wi?Fi enregistr</span><span class=\"v ");
  html += ssid.length() ? F("ok") : F("warn");
  html += F("\">");
  html += ssid.length() ? esc(ssid) : String("non");
  html += F("</span></div>");
  html += F("<div class=row><span class=k>Nom / lieu</span><span class=v>");
  html += probeName.length() || probeZone.length() ? esc(probeName) + (probeZone.length() ? String("  ") + esc(probeZone) : String("")) : String("");
  html += F("</span></div>");
  html += F("<div class=row><span class=k>Mmoire libre</span><span class=v>");
  html += String(ESP.getFreeHeap());
  html += F(" o</span></div>");

  html += F("<div class=row><span class=k>Sondes Dallas</span><span class=\"v ");
  html += slotCount > 0 ? F("ok") : F("bad");
  html += F("\">");
  html += String(slotCount);
  html += F("</span></div>");

  if (bench) {
    html += F("<p class=warn style=\"margin:.8rem 0 0;font-size:.9rem\">Mode banc dessai : pas de lecture relle.</p>");
  } else if (slotCount == 0) {
    html += F("<p class=bad style=\"margin:.8rem 0 0;font-size:.9rem\">Aucune sonde sur le bus. Vrifiez le cblage (3V3, GND, DATA), la rsistance 4,7&nbsp;k? et la broche GPIO ");
    html += String(gpioPin);
    html += F(".</p>");
  } else {
    html += F("<ul>");
    for (int i = 0; i < slotCount; i++) {
      char rom[17];
      formatRom(slots[i].addr, rom);
      html += F("<li><b>");
      html += esc(String(slots[i].label));
      html += F("</b>  ");
      html += rom;
      html += F("  ");
      if (temps[i] < -55.0f || temps[i] > 125.0f) {
        html += F("<span class=bad>lecture impossible</span>");
      } else {
        html += F("<span class=ok>");
        html += String(temps[i], 2);
        html += F(" C</span>");
      }
      html += F("</li>");
    }
    html += F("</ul>");
  }

    html += F("<p class=lead style=\"margin:1rem 0 .4rem\">Radar ");
  html += radarModel;
  html += F("</p><svg viewBox=\"0 0 320 200\" width=\"100%\" style=\"background:#0f1720;border-radius:1rem\">");
  html += F("<line x1=\"160\" y1=\"190\" x2=\"160\" y2=\"20\" stroke=\"#94a3b8\" stroke-dasharray=\"3 3\"/>");
  for (int i = 0; i < radarDotCount; i++) {
    float range = strcmp(radarModel, "ld2450") == 0 ? 8.0f : 40.0f;
    int px = 160 + (int)(radarDots[i].x / range * 140);
    int py = 190 - (int)(radarDots[i].y / range * 160);
    html += F("<circle cx=\"");
    html += String(px);
    html += F("\" cy=\"");
    html += String(py);
    html += F("\" r=\"6\" fill=\"#fb923c\"/>");
  }
  if (radarDotCount == 0) html += F("<text x=\"16\" y=\"28\" fill=\"#e2e8f0\" font-size=\"13\">Aucune cible</text>");
  html += F("</svg>");
  html += F("<div class=row><span class=k>Page</span><span class=v>");
  if (WiFi.status() == WL_CONNECTED) html += WiFi.localIP().toString();
  else html += F("192.168.4.1");
  html += F("</span></div>");

html += F("<a class=btn href=/diag>Relancer le diagnostic</a>");
  html += F("<a class=\"btn btn-ghost\" href=/>Retour  la configuration</a>");
  html += F("</div></div></body></html>");
  return html;
}

String savedHtml() {
  String html = F("<!doctype html><html lang=fr><head><meta charset=utf-8>");
  html += F("<meta name=viewport content=\"width=device-width,initial-scale=1\">");
  html += F("<title>DevForgeESP</title><style>");
  html += F("body{margin:0;min-height:100dvh;display:grid;place-items:center;font-family:system-ui,sans-serif;");
  html += F("background:#eef3f7;color:#0f172a;padding:1.25rem}");
  html += F(".card{max-width:22rem;background:#fff;border:1px solid #d5dee8;border-radius:1.25rem;padding:1.5rem;");
  html += F("box-shadow:0 10px 30px rgba(15,23,42,.06);text-align:center}");
  html += F("h1{margin:0 0 .5rem;font-size:1.6rem;font-weight:800;color:#0d6e63}");
  html += F("p{margin:0;color:#475569;line-height:1.45}</style></head><body><div class=card>");
  html += F("<h1>Cest enregistr</h1><p>La sonde redmarre et rejoint le Wi?Fi. Nom et emplacement seront visibles dans DevForgeESP.</p>");
  html += F("</div></body></html>");
  return html;
}

void handleRoot() {
  portal.send(200, "text/html", pageHtml());
}

void handleDiag() {
  portal.send(200, "text/html", diagHtml());
}

void handleSave() {
  if (!portal.hasArg("ssid")) {
    portal.send(400, "text/plain", "Wi-Fi manquant");
    return;
  }
  ssid = portal.arg("ssid");
  pass = portal.hasArg("pass") ? portal.arg("pass") : "";
  probeName = portal.hasArg("name") ? portal.arg("name") : "";
  probeZone = portal.hasArg("place") ? portal.arg("place") : "";
  clipField(ssid, 64);
  clipField(pass, 64);
  clipField(probeName, 40);
  clipField(probeZone, 40);
  saveConfig();
  portal.send(200, "text/html", savedHtml());
  Serial.println("Wi-Fi enregistre");
  scheduleReboot();
}

void enterPortal() {
  if (portalOn) return;
  WiFi.mode(WIFI_AP);
  WiFi.softAPConfig(IPAddress(192, 168, 4, 1), IPAddress(192, 168, 4, 1), IPAddress(255, 255, 255, 0));
  String name = portalSsid();
  WiFi.softAP(name.c_str());
  dns.start(53, "*", WiFi.softAPIP());
  portal.on("/", HTTP_GET, handleRoot);
  portal.on("/diag", HTTP_GET, handleDiag);
  portal.on("/api/status", HTTP_GET, handleApiStatus);
  portal.on("/api/sensors", HTTP_GET, handleApiSensors);
  portal.on("/api/radar", HTTP_GET, handleRadar);
  portal.on("/api/radar/config", HTTP_GET, handleRadarConfig);
  portal.on("/api/radar/config", HTTP_POST, handleRadarConfig);
  portal.on("/api/config", HTTP_GET, handleApiConfig);
  portal.on("/api/config", HTTP_POST, handleApiConfig);
  portal.on("/api/scan", HTTP_GET, handleWifiScan);
  portal.on("/connect", HTTP_POST, handleConnect);
  portal.on("/generate_204", HTTP_GET, handleRoot);
  portal.on("/hotspot-detect.html", HTTP_GET, handleRoot);
  portal.on("/connecttest.txt", HTTP_GET, handleRoot);
  portal.on("/ncsi.txt", HTTP_GET, handleRoot);
  portal.on("/save", HTTP_POST, handleSave);
  portal.onNotFound(handleRoot);
  portal.begin();
  portalOn = true;
  wifiStarted = 0;
  Serial.print("Portail ");
  Serial.println(name);
}

void ensureSensor() {
  if (bench) return;
  if (sensors) return;
  wire = new OneWire(gpioPin);
  sensors = new DallasTemperature(wire);
  sensors->begin();
}

bool romEqual(const uint8_t a[8], const uint8_t b[8]) {
  for (int i = 0; i < 8; i++) if (a[i] != b[i]) return false;
  return true;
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

  char printed[8][17];
  int printedCount = 0;
  slotCount = 0;
  for (int i = 0; i < found && slotCount < 8; i++) {
    uint8_t addr[8];
    if (!sensors->getAddress(addr, i)) continue;
    for (int b = 0; b < 8; b++) slots[slotCount].addr[b] = addr[b];
    strncpy(slots[slotCount].label, "Dallas", sizeof(slots[slotCount].label));
    slots[slotCount].label[sizeof(slots[slotCount].label) - 1] = 0;
    for (int j = 0; j < labelCount; j++) {
      if (!romEqual(labelSlots[j].addr, addr)) continue;
      if (!labelSlots[j].label[0] || strcmp(labelSlots[j].label, "Dallas") == 0) continue;
      strncpy(slots[slotCount].label, labelSlots[j].label, sizeof(slots[slotCount].label));
      slots[slotCount].label[sizeof(slots[slotCount].label) - 1] = 0;
      break;
    }
    formatRom(addr, printed[printedCount]);
    printedCount++;
    slotCount++;
  }

  bool changed = printedCount != announcedCount;
  if (!changed) {
    for (int i = 0; i < printedCount; i++) {
      if (strcmp(printed[i], announced[i]) != 0) {
        changed = true;
        break;
      }
    }
  }
  if (!changed) return;
  announcedCount = printedCount;
  for (int i = 0; i < printedCount; i++) strncpy(announced[i], printed[i], sizeof(announced[i]));
  if (printedCount == 0) {
    Serial.println("Aucune sonde Dallas sur le bus");
    return;
  }
  for (int i = 0; i < printedCount; i++) {
    Serial.print("DALLAS ");
    Serial.println(printed[i]);
  }
}


#if !defined(ESP8266)
// UART2 GPIO16/17. LD2450 = 256000 (AA FF 03 00 ... 55 CC, 3x8 octets).
// LD2451 = 115200 (F4 F3 F2 F1 | len | cibles | F8 F7 F6 F5). Bascule si silence.
static const int RADAR_RX = 16;
static const int RADAR_TX = 17;
static uint8_t radarBuf[160];
static int radarLen = 0;
static bool radarFast = false;
static unsigned long radarSeen = 0;
static unsigned long radarSent = 0;
static unsigned long radarFramesOk = 0;
static unsigned long radarFramesBad = 0;
static unsigned long radarLastLog = 0;
static unsigned long radarBytesTotal = 0;
static uint8_t radarLastBytes[8];
static int radarRxPin = 16;
static int radarTxPin = 17;
static int radarPinConfig = 0;
static bool radarConfigured = false;

struct Ld2451Target {
  int16_t x;
  int16_t y;
  int16_t speed;
  uint16_t distance;
  int16_t angle;
  int16_t snr;
  uint8_t direction;
};

static Ld2451Target ld2451Targets[10];
static int ld2451MaxTargets = 0;

void radarEnterConfig() {
  uint8_t cmd[] = {0xFF, 0x00, 0x01, 0x00, 0x00, 0x01, 0x0F, 0x00, 0x11, 0xF0};
  Serial2.write(cmd, 10);
  Serial2.flush();
  delay(100);
}

void radarExitConfig() {
  uint8_t cmd[] = {0xFF, 0x00, 0x02, 0x00, 0x00, 0x02, 0x0F, 0x00, 0x13, 0xF0};
  Serial2.write(cmd, 10);
  Serial2.flush();
  delay(100);
}

// NON FIABLE (conservé tel quel, firmware maison déconseillé) : ces octets ne sont pas des commandes
// LD2451 (protocole HLK V1.03 : FD FC FB FA | len | cmd | valeur | 04 03 02 01), le radar les ignore.
// Le décodage parseLd2451() suppose des cibles de 13 octets alors que le LD2451 envoie
// nb_cibles | alarme | N x 5 octets. Version correcte : components/ld2451 (ESPHome).
void radarSetPresenceProfile() {
  radarEnterConfig();
  uint8_t maxDist[] = {0xFF, 0x00, 0x07, 0x00, 0x02, 0x00, 0x64, 0x6D, 0x0F, 0xD9, 0xF0};
  Serial2.write(maxDist, 11);
  delay(50);
  uint8_t direction[] = {0xFF, 0x00, 0x08, 0x00, 0x01, 0x02, 0x0F, 0x00, 0x0C, 0xF0};
  Serial2.write(direction, 10);
  delay(50);
  uint8_t minSpeed[] = {0xFF, 0x00, 0x09, 0x00, 0x02, 0x00, 0x00, 0x0B, 0x0F, 0x16, 0xF0};
  Serial2.write(minSpeed, 11);
  delay(50);
  radarExitConfig();
  Serial.println("LD2451 profil présence : portée 10m, 2 directions, vitesse min 0");
}

static int16_t ld2450Axis(uint8_t lo, uint8_t hi) {
  uint16_t raw = (uint16_t)lo | ((uint16_t)hi << 8);
  int mag = raw & 0x7FFF;
  return (raw & 0x8000) ? (int16_t)mag : (int16_t)-mag;
}

static void publishRadarTargets(const char* model, int count, const float* x, const float* y,
                                 const float* dist, const float* speed, const int* toward, const char* speedUnit) {
  if (deviceId.length() == 0 || !mqttClient.connected()) return;
  if (millis() - radarSent < 200) return;
  radarSent = millis();
  String metrics = "[";
  metrics += "{\"key\":\"target_count\",\"value\":" + String(count);
  metrics += ",\"unit\":\"\",\"tags\":{\"model\":\"" + String(model) + "\"}}";
  for (int i = 0; i < count && i < 5; i++) {
    float angle = atan2f(x[i], y[i]) * 57.29578f;
    metrics += ",{\"key\":\"target_" + String(i + 1) + "\",\"value\":" + String(dist[i], 2);
    metrics += ",\"unit\":\"m\",\"tags\":{\"model\":\"" + String(model) + "\"";
    metrics += ",\"a\":" + String(angle, 1);
    metrics += ",\"s\":" + String(speed[i], 2);
    metrics += ",\"su\":\"" + String(speedUnit) + "\"";
    metrics += ",\"d\":" + String(toward[i] ? 1 : 0);
    metrics += ",\"x\":" + String(x[i], 2);
    metrics += ",\"y\":" + String(y[i], 2) + "}}";
  }
  metrics += "]";
  String topic = String("dfesp/device/") + deviceId + "/telemetry";
  String payload = "{\"device_id\":\"" + deviceId + "\",\"chip\":\"" + DFESP_CHIP;
  payload += "\",\"fw\":\"" + String(DFESP_FW_VERSION) + "\",\"rssi\":" + String(WiFi.RSSI());
  payload += ",\"ip\":\"" + WiFi.localIP().toString() + "\"";
  payload += ",\"profile\":\"radar\",\"metrics\":" + metrics + "}";
  if (mqttClient.publish(topic.c_str(), payload.c_str())) Serial.println(payload);
}

static bool parseLd2450() {
  int start = -1;
  for (int i = 0; i + 3 < radarLen; i++) {
    if (radarBuf[i] == 0xAA && radarBuf[i + 1] == 0xFF && radarBuf[i + 2] == 0x03 && radarBuf[i + 3] == 0x00) {
      start = i;
      break;
    }
  }
  if (start < 0) return false;
  if (start > 0) {
    memmove(radarBuf, radarBuf + start, radarLen - start);
    radarLen -= start;
  }
  if (radarLen < 30) return true;
  if (radarBuf[28] != 0x55 || radarBuf[29] != 0xCC) {
    memmove(radarBuf, radarBuf + 1, radarLen - 1);
    radarLen -= 1;
    return true;
  }
  float x[3], y[3], dist[3], speed[3];
  int toward[3];
  int count = 0;
  for (int i = 0; i < 3; i++) {
    const uint8_t* b = radarBuf + 4 + i * 8;
    int16_t xmm = ld2450Axis(b[0], b[1]);
    int16_t ymm = ld2450Axis(b[2], b[3]);
    int16_t spd = ld2450Axis(b[4], b[5]);
    if (xmm == 0 && ymm == 0 && spd == 0) continue;
    x[count] = xmm / 1000.0f;
    y[count] = ymm / 1000.0f;
    dist[count] = sqrtf(x[count] * x[count] + y[count] * y[count]);
    speed[count] = spd / 100.0f;
    toward[count] = spd > 0 ? 1 : 0;
    count++;
  }
  radarDotCount = count > 5 ? 5 : count;
  strncpy(radarModel, "ld2450", sizeof(radarModel));
  for (int i = 0; i < 5; i++) radarDots[i].on = i < radarDotCount;
  for (int i = 0; i < radarDotCount; i++) {
    radarDots[i].x = x[i]; radarDots[i].y = y[i]; radarDots[i].dist = dist[i]; radarDots[i].speed = speed[i];
  }
  radarSeen = millis();
  radarFramesOk++;
  publishRadarTargets("ld2450", count, x, y, dist, speed, toward, "m/s");
  
  // Log série périodique (1x par seconde max)
  if (millis() - radarLastLog > 1000) {
    radarLastLog = millis();
    Serial.print("RADAR ld2450 targets=");
    Serial.print(count);
    Serial.print(" frames_ok=");
    Serial.print(radarFramesOk);
    Serial.print(" frames_bad=");
    Serial.println(radarFramesBad);
  }
  
  memmove(radarBuf, radarBuf + 30, radarLen - 30);
  radarLen -= 30;
  return true;
}

static bool parseLd2451() {
  int start = -1;
  for (int i = 0; i + 3 < radarLen; i++) {
    if (radarBuf[i] == 0xF4 && radarBuf[i + 1] == 0xF3 && radarBuf[i + 2] == 0xF2 && radarBuf[i + 3] == 0xF1) {
      start = i;
      break;
    }
  }
  if (start < 0) return false;
  if (start > 0) {
    memmove(radarBuf, radarBuf + start, radarLen - start);
    radarLen -= start;
  }
  if (radarLen < 10) return true;
  uint16_t len = radarBuf[4] | (radarBuf[5] << 8);
  if (len > 200) {
    radarFramesBad++;
    radarLen = 0;
    return true;
  }
  int frame = 6 + len + 4;
  if (radarLen < frame) return true;
  if (radarBuf[6 + len] != 0xF8 || radarBuf[6 + len + 1] != 0xF7 || radarBuf[6 + len + 2] != 0xF6 || radarBuf[6 + len + 3] != 0xF5) {
    radarFramesBad++;
    radarLen = 0;
    return true;
  }
  
  float x[10], y[10], dist[10], speed[10];
  int toward[10];
  int count = 0;
  
  const uint8_t* payload = radarBuf + 6;
  int offset = 0;
  while (offset + 13 <= len && count < 10) {
    int16_t tx = payload[offset] | (payload[offset + 1] << 8);
    int16_t ty = payload[offset + 2] | (payload[offset + 3] << 8);
    int16_t tspeed = payload[offset + 4] | (payload[offset + 5] << 8);
    uint16_t tdist = payload[offset + 6] | (payload[offset + 7] << 8);
    int16_t tangle = payload[offset + 8] | (payload[offset + 9] << 8);
    int16_t tsnr = payload[offset + 10] | (payload[offset + 11] << 8);
    uint8_t tdir = payload[offset + 12];
    
    ld2451Targets[count].x = tx;
    ld2451Targets[count].y = ty;
    ld2451Targets[count].speed = tspeed;
    ld2451Targets[count].distance = tdist;
    ld2451Targets[count].angle = tangle;
    ld2451Targets[count].snr = tsnr;
    ld2451Targets[count].direction = tdir;
    
    x[count] = tx / 1000.0f;
    y[count] = ty / 1000.0f;
    dist[count] = tdist / 100.0f;
    speed[count] = tspeed / 100.0f;
    toward[count] = tdir == 1 ? 1 : 0;
    count++;
    offset += 13;
  }
  
  ld2451MaxTargets = count;
  radarDotCount = count > 5 ? 5 : count;
  strncpy(radarModel, "ld2451", sizeof(radarModel));
  for (int i = 0; i < 5; i++) radarDots[i].on = i < radarDotCount;
  for (int i = 0; i < radarDotCount; i++) {
    radarDots[i].x = x[i]; radarDots[i].y = y[i]; radarDots[i].dist = dist[i]; radarDots[i].speed = speed[i];
  }
  radarSeen = millis();
  radarFramesOk++;
  publishRadarTargets("ld2451", count, x, y, dist, speed, toward, "m/s");
  
  if (millis() - radarLastLog > 1000) {
    radarLastLog = millis();
    Serial.print("RADAR ld2451 targets=");
    Serial.print(count);
    Serial.print(" frames_ok=");
    Serial.print(radarFramesOk);
    Serial.print(" frames_bad=");
    Serial.println(radarFramesBad);
  }
  
  memmove(radarBuf, radarBuf + frame, radarLen - frame);
  radarLen -= frame;
  return true;
}

static void beginRadar() {
  Serial2.begin(radarFast ? 256000 : 115200, SERIAL_8N1, radarRxPin, radarTxPin);
  radarLen = 0;
  for (int i = 0; i < 8; i++) radarLastBytes[i] = 0;
  Serial.print("Radar RX=");
  Serial.print(radarRxPin);
  Serial.print(" TX=");
  Serial.print(radarTxPin);
  Serial.print(" @ ");
  Serial.print(radarFast ? 256000 : 115200);
  Serial.println(" baud");
  delay(500);
  if (!radarConfigured) {
    radarSetPresenceProfile();
    radarConfigured = true;
  }
}

static void serviceRadar() {
  while (Serial2.available() && radarLen < (int)sizeof(radarBuf)) {
    uint8_t b = (uint8_t)Serial2.read();
    radarBuf[radarLen++] = b;
    radarBytesTotal++;
    for (int i = 0; i < 7; i++) radarLastBytes[i] = radarLastBytes[i + 1];
    radarLastBytes[7] = b;
  }
  bool known = radarFast ? parseLd2450() : parseLd2451();
  if (!known && radarLen > 120) {
    radarFramesBad++;
    radarLen = 0;
  }
  if (radarSeen == 0 && radarBytesTotal > 0) radarSeen = millis();
  if (radarBytesTotal > 50 && millis() - radarSeen > 5000 && radarFramesOk == 0) {
    Serial2.end();
    radarPinConfig++;
    if (radarPinConfig % 4 == 1) {
      radarRxPin = 17; radarTxPin = 16;
      Serial.println("Test broches inversées RX=17/TX=16");
    } else if (radarPinConfig % 4 == 2) {
      radarRxPin = 16; radarTxPin = 17; radarFast = true;
      Serial.println("Test 256000 baud RX=16/TX=17");
    } else if (radarPinConfig % 4 == 3) {
      radarRxPin = 17; radarTxPin = 16;
      Serial.println("Test 256000 baud RX=17/TX=16");
    } else {
      radarRxPin = 16; radarTxPin = 17; radarFast = false;
      Serial.println("Retour config initiale RX=16/TX=17 @ 115200");
    }
    beginRadar();
    radarSeen = millis();
    radarBytesTotal = 0;
  }
}
#endif

void handleApiStatus() {
  String json = "{\"device_id\":\"" + deviceId + "\"";
  json += ",\"fw_version\":\"" + String(DFESP_FW_VERSION) + "\"";
  json += ",\"chip\":\"" + String(DFESP_CHIP) + "\"";
  json += ",\"uptime_ms\":" + String(millis());
  json += ",\"free_heap\":" + String(ESP.getFreeHeap());
  json += ",\"wifi_ssid\":\"" + WiFi.SSID() + "\"";
  json += ",\"wifi_rssi\":" + String(WiFi.RSSI());
  json += ",\"wifi_ip\":\"" + WiFi.localIP().toString() + "\"";
  json += ",\"mqtt_enabled\":true";
  json += ",\"mqtt_connected\":" + String(mqttClient.connected() ? "true" : "false");
  json += "}";
  portal.send(200, "application/json", json);
}

void handleApiSensors() {
  if (sensors && slotCount > 0) {
    sensors->requestTemperatures();
  }
  
  String json = "{\"sensors\":[";
  for (int i = 0; i < slotCount; i++) {
    if (i > 0) json += ",";
    char rom[17];
    formatRom(slots[i].addr, rom);
    float temp = sensors ? sensors->getTempC(slots[i].addr) : -127.0;
    json += "{\"id\":\"" + String(rom) + "\"";
    json += ",\"name\":\"" + String(slots[i].label) + "\"";
    json += ",\"type\":\"temperature\"";
    json += ",\"value\":" + String(temp, 2);
    json += ",\"unit\":\"°C\"}";
  }
  json += "]}";
  portal.send(200, "application/json", json);
}

void handleRadar() {
#if !defined(ESP8266)
  String json = "{\"model\":\"" + String(radarModel) + "\"";
  json += ",\"rx_pin\":" + String(radarRxPin);
  json += ",\"tx_pin\":" + String(radarTxPin);
  json += ",\"baud\":" + String(radarFast ? 256000 : 115200);
  json += ",\"pin_config\":" + String(radarPinConfig);
  json += ",\"frames_ok\":" + String(radarFramesOk);
  json += ",\"frames_bad\":" + String(radarFramesBad);
  json += ",\"bytes_total\":" + String(radarBytesTotal);
  json += ",\"last_bytes\":\"";
  for (int i = 0; i < 8; i++) {
    if (radarLastBytes[i] < 16) json += "0";
    json += String(radarLastBytes[i], HEX);
  }
  json += "\",\"target_count\":" + String(radarDotCount);
  json += ",\"targets\":[";
  for (int i = 0; i < radarDotCount; i++) {
    if (i > 0) json += ",";
    json += "{\"x\":" + String(radarDots[i].x, 2);
    json += ",\"y\":" + String(radarDots[i].y, 2);
    json += ",\"dist\":" + String(radarDots[i].dist, 2);
    json += ",\"speed\":" + String(radarDots[i].speed, 2);
    json += ",\"on\":" + String(radarDots[i].on ? "true" : "false") + "}";
  }
  json += "]}";
  portal.send(200, "application/json; charset=utf-8", json);
#else
  portal.send(404, "text/plain", "Radar ESP32 uniquement");
#endif
}

void handleRadarConfig() {
#if !defined(ESP8266)
  if (portal.method() == HTTP_GET) {
    String json = "{\"model\":\"ld2451\"";
    json += ",\"configured\":" + String(radarConfigured ? "true" : "false");
    json += ",\"max_targets\":" + String(ld2451MaxTargets);
    json += ",\"profile\":\"human_presence\"";
    json += ",\"max_distance_m\":10";
    json += ",\"direction\":\"both\"";
    json += ",\"min_speed_ms\":0";
    json += "}";
    portal.send(200, "application/json; charset=utf-8", json);
    return;
  }
  String reqToken = portal.hasArg("token") ? portal.arg("token") : portal.header("X-Device-Token");
  bool allowPairing = deviceId.length() == 0 && millis() < 300000;
  if (!allowPairing && reqToken != deviceToken) {
    portal.send(403, "application/json; charset=utf-8", "{\"ok\":false,\"msg\":\"Token required\"}");
    return;
  }
  if (portal.hasArg("profile") && portal.arg("profile") == "human_presence") {
    radarSetPresenceProfile();
    portal.send(200, "application/json; charset=utf-8", "{\"ok\":true,\"msg\":\"Profil appliqué\"}");
    return;
  }
  portal.send(400, "application/json; charset=utf-8", "{\"ok\":false,\"msg\":\"Profil inconnu\"}");
#else
  portal.send(404, "text/plain", "Radar ESP32 uniquement");
#endif
}

void handleApiConfig() {
  if (portal.method() == HTTP_POST) {
    String reqToken = portal.hasArg("token") ? portal.arg("token") : portal.header("X-Device-Token");
    bool allowPairing = deviceId.length() == 0 && millis() < 300000;
    if (!allowPairing && reqToken != deviceToken) {
      portal.send(403, "application/json; charset=utf-8", "{\"ok\":false,\"msg\":\"Token required\"}");
      return;
    }
    bool changed = false;
    if (portal.hasArg("device_id")) {
      deviceId = portal.arg("device_id");
      clipField(deviceId, 40);
      changed = true;
    }
    if (portal.hasArg("device_token")) {
      deviceToken = portal.arg("device_token");
      clipField(deviceToken, 64);
      changed = true;
    }
    if (portal.hasArg("mqtt_host")) {
      mqttHost = portal.arg("mqtt_host");
      clipField(mqttHost, 64);
      changed = true;
    }
    if (portal.hasArg("mqtt_port")) {
      mqttPort = portal.arg("mqtt_port").toInt();
      changed = true;
    }
    if (changed) {
      saveConfig();
      portal.send(200, "application/json; charset=utf-8", "{\"ok\":true,\"msg\":\"Config updated\"}");
      scheduleReboot();
    } else {
      portal.send(400, "application/json; charset=utf-8", "{\"ok\":false,\"msg\":\"No fields\"}");
    }
  } else {
    String json = "{\"device_id\":\"" + deviceId + "\"";
    json += ",\"mqtt_host\":\"" + mqttHost + "\"";
    json += ",\"mqtt_port\":" + String(mqttPort);
    json += ",\"ssid\":\"" + ssid + "\"";
    json += ",\"probe_name\":\"" + probeName + "\"";
    json += ",\"probe_zone\":\"" + probeZone + "\"";
    json += ",\"pairing_allowed\":" + String((deviceId.length() == 0 && millis() < 300000) ? "true" : "false");
    json += ",\"uptime_ms\":" + String(millis()) + "}";
    portal.send(200, "application/json; charset=utf-8", json);
  }
}

void publishTelemetry(const char* metricsJson) {
  if (deviceId.length() == 0) return;
  String topic = String("dfesp/device/") + deviceId + "/telemetry";
  char payload[672];
  snprintf(payload, sizeof(payload),
    "{\"device_id\":\"%s\",\"chip\":\"%s\",\"fw\":\"%s\",\"rssi\":%d,\"ip\":\"%s\",\"profile\":\"%s\",\"metrics\":%s}",
    deviceId.c_str(), DFESP_CHIP, DFESP_FW_VERSION, WiFi.RSSI(), WiFi.localIP().toString().c_str(),
    slotCount > 0 ? "temperature" : "generic",
    metricsJson && metricsJson[0] ? metricsJson : "[]");
  if (mqttClient.publish(topic.c_str(), payload)) Serial.println(payload);
  else Serial.println("Publication refusee");
}

void publishOne(const uint8_t addr[8], const char* label, float tempC) {
  char rom[17];
  char safe[40];
  formatRom(addr, rom);
  size_t n = 0;
  for (size_t i = 0; label[i] && n + 1 < sizeof(safe); i++) {
    char c = label[i];
    if (c == '"' || c == '\\' || c < 32) continue;
    safe[n++] = c;
  }
  safe[n] = 0;
  if (!n) strncpy(safe, "Dallas", sizeof(safe));
  char metrics[280];
  snprintf(metrics, sizeof(metrics),
    "[{\"key\":\"temp_c\",\"value\":%.2f,\"unit\":\"°C\",\"tags\":{\"address\":\"%s\",\"name\":\"%s\"}}]",
    tempC, rom, safe);
  publishTelemetry(metrics);
}

void publishTemp() {
  if (deviceId.length() == 0) return;
  if (bench) {
    float tempC = 20.0f + sinf(millis() / 10000.0f) * 1.5f;
    if (slotCount == 0) {
      char metrics[120];
      snprintf(metrics, sizeof(metrics),
        "[{\"key\":\"temp_c\",\"value\":%.2f,\"unit\":\"°C\"}]", tempC);
      Serial.printf("Essai sans capteur : %.1f C\n", tempC);
      publishTelemetry(metrics);
      return;
    }
    for (int i = 0; i < slotCount; i++) publishOne(slots[i].addr, slots[i].label, tempC);
    return;
  }
  scanDallas();
  if (slotCount == 0) {
    publishTelemetry("[]");
    return;
  }
  sensors->requestTemperatures();
  for (int i = 0; i < slotCount; i++) {
    float tempC = sensors->getTempC(slots[i].addr);
    if (tempC < -55.0f || tempC > 125.0f) {
      Serial.print("Sonde absente ");
      Serial.println(slots[i].label);
      continue;
    }
    Serial.printf("%s : %.2f C\n", slots[i].label, tempC);
    publishOne(slots[i].addr, slots[i].label, tempC);
  }
}


// Statut publie a la connexion MQTT : IP, RSSI et version remontent sans attendre une mesure.
void publishStatus() {
  if (deviceId.length() == 0 || !mqttClient.connected()) return;
  String topic = String("dfesp/device/") + deviceId + "/telemetry";
  String payload = "{\"device_id\":\"" + deviceId + "\",\"chip\":\"" + String(DFESP_CHIP) + "\"";
  payload += ",\"fw\":\"" + String(DFESP_FW_VERSION) + "\",\"rssi\":" + String(WiFi.RSSI());
  payload += ",\"ip\":\"" + WiFi.localIP().toString() + "\",\"metrics\":[]}";
  mqttClient.publish(topic.c_str(), payload.c_str());
}

// <deviceId>.local : la fiche peut retrouver la carte par mDNS.
void startMdns() {
  if (mdnsOn || deviceId.length() == 0) return;
  String host = deviceId;
  host.toLowerCase();
  if (MDNS.begin(host.c_str())) {
    MDNS.addService("http", "tcp", 80);
    mdnsOn = true;
    Serial.print("mDNS ");
    Serial.print(host);
    Serial.println(".local");
  }
}

// POST {api}/api/devices/{id}/heartbeat, en-tete X-Device-Token. Silencieux en cas d'echec.
void sendHeartbeat() {
  if (deviceId.length() == 0 || deviceToken.length() == 0 || apiBase.length() == 0) return;
  if (WiFi.status() != WL_CONNECTED) return;
#if defined(ESP8266)
  // TLS trop lourd en RAM sur 8266 (meme raison que MQTT en clair) : presence via MQTT seulement.
  if (apiBase.startsWith("https://")) return;
#endif
  String url = apiBase + "/api/devices/" + deviceId + "/heartbeat";
  String body = "{\"ip\":\"" + WiFi.localIP().toString() + "\",\"rssi\":" + String(WiFi.RSSI());
  body += ",\"fw\":\"" + String(DFESP_FW_VERSION) + "\"}";
  HTTPClient http;
  bool started = false;
  WiFiClientSecure tlsClient;
  WiFiClient plainClient;
  if (url.startsWith("https://")) {
    tlsClient.setInsecure();
    started = http.begin(tlsClient, url);
  } else {
    started = http.begin(plainClient, url);
  }
  if (!started) return;
  http.setTimeout(4000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Token", deviceToken);
  int code = http.POST(body);
  http.end();
  Serial.printf("Heartbeat %d\n", code);
}

void startStationHttp() {
  if (stationHttp || portalOn) return;
  portal.on("/", HTTP_GET, handleRoot);
  portal.on("/diag", HTTP_GET, handleDiag);
  portal.on("/api/status", HTTP_GET, handleApiStatus);
  portal.on("/api/sensors", HTTP_GET, handleApiSensors);
  portal.on("/api/radar", HTTP_GET, handleRadar);
  portal.on("/api/radar/config", HTTP_GET, handleRadarConfig);
  portal.on("/api/radar/config", HTTP_POST, handleRadarConfig);
  portal.on("/api/config", HTTP_GET, handleApiConfig);
  portal.on("/api/config", HTTP_POST, handleApiConfig);
  portal.on("/api/scan", HTTP_GET, handleWifiScan);
  portal.on("/save", HTTP_POST, handleSave);
  portal.begin();
  stationHttp = true;
  startMdns();
  Serial.print("Diagnostic http://");
  Serial.println(WiFi.localIP());
}

void serviceRun() {
  if (ssid.length() == 0 && wifiNetworkCount == 0) {
    enterPortal();
    return;
  }
  if (WiFi.status() == WL_CONNECTED) startStationHttp();
  if (WiFi.status() != WL_CONNECTED) {
    if (wifiStarted == 0) {
      WiFi.mode(WIFI_STA);
#if defined(ESP8266)
      WiFi.setSleepMode(WIFI_NONE_SLEEP);
#else
      WiFi.setSleep(false);
#endif
      if (!tryConnectMultiWifi()) {
        Serial.println("Aucun réseau disponible → portail");
        enterPortal();
        return;
      }
      wifiStarted = millis();
      Serial.println("Connecté Wi-Fi");
    } else if (millis() - wifiStarted > 20000) {
      Serial.println("Wi-Fi absent, ouverture du portail");
      WiFi.disconnect(true);
      wifiStarted = 0;
      enterPortal();
    }
    return;
  }
  // Heartbeat independant de MQTT : la fiche connait l'IP meme si le courtier est injoignable.
  if (millis() >= nextHeartbeat) {
    nextHeartbeat = millis() + HEARTBEAT_MS;
    sendHeartbeat();
  }
  if (!mqttClient.connected()) {
    if (millis() >= nextMqtt) {
      nextMqtt = millis() + 3000;
      mqttClient.setCallback(onMqttMessage);
      mqttClient.setServer(mqttHost.c_str(), mqttPort);
      mqttClient.setBufferSize(1024);
      if (mqttClient.connect(deviceId.c_str())) {
        String cmdTopic = String("dfesp/device/") + deviceId + "/cmd";
        mqttClient.subscribe(cmdTopic.c_str());
        publishStatus();
        Serial.println(mqttUsesWebSocket() ? "MQTT WebSocket ouvert" : "MQTT ouvert");
        Serial.print("Cmd ");
        Serial.println(cmdTopic);
      } else {
        Serial.printf("MQTT refuse, etat %d\n", mqttClient.state());
      }
    }
    return;
  }
  mqttClient.loop();
  serviceOta();
#if !defined(ESP8266)
  serviceRadar();
#endif
  if (millis() >= nextPublish) {
    nextPublish = millis() + (unsigned long)periodSec * 1000UL;
    publishTemp();
  }
}

void setup() {
  Serial.begin(115200);
  delay(300);
  Serial.println("DFESP boot");
  loadConfig();
  scanDallas();
  nextScan = millis() + 4000UL;
  if (ssid.length() == 0) enterPortal();
  // Aprs Preferences / portail : le flash USB peut envoyer la config srie.
#if !defined(ESP8266)
  beginRadar();
#endif
  Serial.println("DFESP ready");
}

void loop() {
  serviceSerial();
#if !defined(ESP8266)
  serviceRadar();
#endif
  if (!bench && millis() >= nextScan) {
    nextScan = millis() + 4000UL;
    scanDallas();
  }
  if (portalOn) {
    dns.processNextRequest();
    portal.handleClient();
    return;
  }
  serviceRun();
  if (stationHttp) portal.handleClient();
#if defined(ESP8266)
  if (mdnsOn) MDNS.update();
#endif
}

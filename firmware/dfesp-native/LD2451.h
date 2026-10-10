/**
 * Bibliothèque HLK-LD2451 Radar 24GHz
 * 
 * Protocole UART 256000 bauds
 * Format des trames : 
 *   Header: 0xAA 0xFF 0x03 0x00
 *   Données: targets, distance, vitesse, angle
 *   Footer: 0x55 0xCC
 * 
 * Doc officielle : https://drive.google.com/file/d/1CYgZTaL4ab7rtGJjfAFKnTUZW3EpU28J
 */

#ifndef LD2451_H
#define LD2451_H

#include <Arduino.h>

#define LD2451_BAUD 256000
#define LD2451_BUFFER_SIZE 512
#define LD2451_MAX_TARGETS 3

struct LD2451Target {
  bool valid;
  float x;           // Position X en cm (-600 à 600)
  float y;           // Position Y en cm (0 à 600)
  float speed;       // Vitesse en cm/s
  uint16_t distance; // Distance en cm
  uint16_t angle;    // Angle en degrés (0-360)
  uint8_t resolution; // Résolution en cm
};

struct LD2451Data {
  uint8_t targetCount;
  LD2451Target targets[LD2451_MAX_TARGETS];
  unsigned long lastUpdate;
  bool connected;
};

class LD2451 {
public:
  LD2451(HardwareSerial* serial, int rxPin, int txPin);
  
  bool begin();
  void update();
  
  LD2451Data getData() const { return data; }
  uint8_t getTargetCount() const { return data.targetCount; }
  LD2451Target getTarget(uint8_t index) const;
  bool isConnected() const { return data.connected; }
  
  // Configuration
  void setMaxDistance(uint16_t cm);
  void setMaxSpeed(uint16_t cmPerSec);
  void setSensitivity(uint8_t level); // 0-9
  void restart();
  
private:
  HardwareSerial* serial_;
  int rxPin_;
  int txPin_;
  
  uint8_t buffer_[LD2451_BUFFER_SIZE];
  uint16_t bufferPos_;
  LD2451Data data;
  unsigned long lastDataTime_;
  
  void parseFrame();
  bool validateChecksum(uint8_t* frame, uint16_t len);
  void sendCommand(uint8_t cmd, uint8_t* params, uint8_t paramLen);
  uint16_t calculateChecksum(uint8_t* data, uint16_t len);
};

#endif

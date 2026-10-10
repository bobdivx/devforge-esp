/**
 * Implémentation HLK-LD2451
 */

#if !defined(ESP8266)
#include "LD2451.h"

LD2451::LD2451(HardwareSerial* serial, int rxPin, int txPin)
  : serial_(serial), rxPin_(rxPin), txPin_(txPin), bufferPos_(0), lastDataTime_(0) {
  memset(&data, 0, sizeof(data));
}

bool LD2451::begin() {
  serial_->begin(LD2451_BAUD, SERIAL_8N1, rxPin_, txPin_);
  
  // Attendre que le radar soit prêt
  delay(1000);
  
  // Test de connexion
  for (int i = 0; i < 10; i++) {
    update();
    if (data.connected) {
      Serial.println("[LD2451] Radar connecté");
      return true;
    }
    delay(100);
  }
  
  Serial.println("[LD2451] Échec connexion radar");
  return false;
}

void LD2451::update() {
  // Lire les données disponibles
  while (serial_->available() && bufferPos_ < LD2451_BUFFER_SIZE) {
    buffer_[bufferPos_++] = serial_->read();
    
    // Chercher le header de frame (0xAA 0xFF 0x03 0x00)
    if (bufferPos_ >= 4) {
      bool foundHeader = false;
      for (uint16_t i = 0; i <= bufferPos_ - 4; i++) {
        if (buffer_[i] == 0xAA && buffer_[i+1] == 0xFF && 
            buffer_[i+2] == 0x03 && buffer_[i+3] == 0x00) {
          
          // Header trouvé, déplacer au début
          if (i > 0) {
            memmove(buffer_, buffer_ + i, bufferPos_ - i);
            bufferPos_ -= i;
          }
          foundHeader = true;
          break;
        }
      }
      
      // Frame complète ? (minimum 30 bytes)
      if (foundHeader && bufferPos_ >= 30) {
        // Vérifier le footer (0x55 0xCC)
        bool foundFooter = false;
        for (uint16_t i = 4; i < bufferPos_ - 1; i++) {
          if (buffer_[i] == 0x55 && buffer_[i+1] == 0xCC) {
            // Frame complète
            parseFrame();
            
            // Supprimer la frame traitée
            memmove(buffer_, buffer_ + i + 2, bufferPos_ - i - 2);
            bufferPos_ -= (i + 2);
            foundFooter = true;
            break;
          }
        }
        
        // Réinitialiser si buffer plein sans footer valide
        if (!foundFooter && bufferPos_ >= LD2451_BUFFER_SIZE - 10) {
          bufferPos_ = 0;
        }
      }
    }
  }
  
  // Timeout de connexion (1 seconde sans données)
  if (millis() - lastDataTime_ > 1000) {
    data.connected = false;
    data.targetCount = 0;
  }
}

void LD2451::parseFrame() {
  // Format de la frame (après header 0xAA 0xFF 0x03 0x00) :
  // [4-5]   : Data length (LSB, MSB)
  // [6]     : Target count
  // Pour chaque target (9 bytes) :
  //   [0-1] : X position (LSB, MSB) signed int16
  //   [2-3] : Y position (LSB, MSB) int16
  //   [4-5] : Speed (LSB, MSB) signed int16
  //   [6-7] : Distance resolution (LSB, MSB) uint16
  //   [8]   : Reserved
  // Footer : 0x55 0xCC
  
  if (bufferPos_ < 10) return;
  
  uint16_t dataLen = buffer_[4] | (buffer_[5] << 8);
  uint8_t targetCount = buffer_[6];
  
  // Limiter le nombre de cibles
  if (targetCount > LD2451_MAX_TARGETS) {
    targetCount = LD2451_MAX_TARGETS;
  }
  
  data.targetCount = targetCount;
  
  // Parser chaque cible
  for (uint8_t i = 0; i < targetCount && i < LD2451_MAX_TARGETS; i++) {
    uint16_t offset = 7 + (i * 9);
    
    if (offset + 9 > bufferPos_) break;
    
    int16_t x_raw = (int16_t)(buffer_[offset] | (buffer_[offset+1] << 8));
    int16_t y_raw = (int16_t)(buffer_[offset+2] | (buffer_[offset+3] << 8));
    int16_t speed_raw = (int16_t)(buffer_[offset+4] | (buffer_[offset+5] << 8));
    uint16_t resolution = buffer_[offset+6] | (buffer_[offset+7] << 8);
    
    // Conversion en cm et calculs
    data.targets[i].valid = (x_raw != 0 || y_raw != 0);
    data.targets[i].x = x_raw / 10.0; // mm -> cm
    data.targets[i].y = y_raw / 10.0;
    data.targets[i].speed = speed_raw / 10.0;
    data.targets[i].resolution = resolution;
    
    // Calculer distance et angle
    float x_cm = data.targets[i].x;
    float y_cm = data.targets[i].y;
    data.targets[i].distance = (uint16_t)sqrt(x_cm * x_cm + y_cm * y_cm);
    data.targets[i].angle = (uint16_t)(atan2(x_cm, y_cm) * 180.0 / PI);
    
    // Normaliser l'angle (0-360)
    if (data.targets[i].angle < 0) {
      data.targets[i].angle += 360;
    }
  }
  
  data.connected = true;
  data.lastUpdate = millis();
  lastDataTime_ = millis();
}

LD2451Target LD2451::getTarget(uint8_t index) const {
  if (index < LD2451_MAX_TARGETS) {
    return data.targets[index];
  }
  LD2451Target empty = {0};
  return empty;
}

bool LD2451::validateChecksum(uint8_t* frame, uint16_t len) {
  // Le LD2451 n'utilise pas de checksum standard dans la frame de données
  // La validation se fait via header/footer
  return true;
}

uint16_t LD2451::calculateChecksum(uint8_t* data, uint16_t len) {
  uint16_t checksum = 0;
  for (uint16_t i = 0; i < len; i++) {
    checksum += data[i];
  }
  return checksum;
}

void LD2451::sendCommand(uint8_t cmd, uint8_t* params, uint8_t paramLen) {
  // Format commande : 
  // 0xFD 0xFC 0xFB 0xFA [length LSB] [length MSB] [cmd] [params...] [checksum LSB] [checksum MSB] 0x04 0x03 0x02 0x01
  
  uint8_t buffer[64];
  uint8_t pos = 0;
  
  // Header
  buffer[pos++] = 0xFD;
  buffer[pos++] = 0xFC;
  buffer[pos++] = 0xFB;
  buffer[pos++] = 0xFA;
  
  // Length (cmd + params)
  uint16_t payloadLen = 1 + paramLen;
  buffer[pos++] = payloadLen & 0xFF;
  buffer[pos++] = (payloadLen >> 8) & 0xFF;
  
  // Command
  buffer[pos++] = cmd;
  
  // Parameters
  for (uint8_t i = 0; i < paramLen; i++) {
    buffer[pos++] = params[i];
  }
  
  // Checksum (sur payload)
  uint16_t checksum = calculateChecksum(buffer + 6, payloadLen);
  buffer[pos++] = checksum & 0xFF;
  buffer[pos++] = (checksum >> 8) & 0xFF;
  
  // Footer
  buffer[pos++] = 0x04;
  buffer[pos++] = 0x03;
  buffer[pos++] = 0x02;
  buffer[pos++] = 0x01;
  
  // Envoyer
  serial_->write(buffer, pos);
  serial_->flush();
  
  delay(50); // Attendre réponse
}

void LD2451::setMaxDistance(uint16_t cm) {
  uint8_t params[2];
  params[0] = cm & 0xFF;
  params[1] = (cm >> 8) & 0xFF;
  sendCommand(0x60, params, 2);
  Serial.printf("[LD2451] Distance max: %d cm\n", cm);
}

void LD2451::setMaxSpeed(uint16_t cmPerSec) {
  uint8_t params[2];
  params[0] = cmPerSec & 0xFF;
  params[1] = (cmPerSec >> 8) & 0xFF;
  sendCommand(0x61, params, 2);
  Serial.printf("[LD2451] Vitesse max: %d cm/s\n", cmPerSec);
}

void LD2451::setSensitivity(uint8_t level) {
  if (level > 9) level = 9;
  uint8_t params[1] = { level };
  sendCommand(0x62, params, 1);
  Serial.printf("[LD2451] Sensibilité: %d\n", level);
}

void LD2451::restart() {
  sendCommand(0xA3, nullptr, 0);
  Serial.println("[LD2451] Redémarrage...");
  delay(2000);
}
#endif

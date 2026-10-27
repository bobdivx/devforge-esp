// Le matelas 365 / Thermoclean ("iBlanket") - helpers protocole BLE
// Rétro-ingénierie de com.lematelas365.app v1.0.2 (React Native, react-native-ble-plx).
// Trame (9 octets) : 'A'(0x41) cmd b2 b3 b4 b5 0x00 cks 'T'(0x54)
//   cks = (cmd + b2 + b3 + b4 + b5 + 0) & 0xFF
#pragma once
#include <vector>
#include <cstdint>

namespace mat365 {

static const uint8_t ST_SINGLE = 0x04;  // 1 place / 1 zone
static const uint8_t ST_DOUBLE = 0x14;  // 2 zones gauche/droite
static const uint8_t CMD_RIGHT_SET = 0x22;
static const uint8_t CMD_RIGHT_POWER = 0x23;

inline std::vector<uint8_t> frame(int cmd, int b2, int b3, int b4, int b5) {
  std::vector<uint8_t> f;
  f.push_back(0x41);
  f.push_back((uint8_t) cmd);
  f.push_back((uint8_t) b2);
  f.push_back((uint8_t) b3);
  f.push_back((uint8_t) b4);
  f.push_back((uint8_t) b5);
  f.push_back(0x00);
  f.push_back((uint8_t) ((cmd + b2 + b3 + b4 + b5) & 0xFF));
  f.push_back(0x54);
  return f;
}

// Une trame d'état est valide si elle fait 9 octets et que l'octet 1 vaut 0x04 ou 0x14.
inline bool status_ok(const std::vector<uint8_t> &s) {
  return s.size() == 9 && (s[1] == ST_SINGLE || s[1] == ST_DOUBLE);
}
inline bool is_double(const std::vector<uint8_t> &s) { return status_ok(s) && s[1] == ST_DOUBLE; }
// Commandes zone gauche (ou zone unique) : dérivées de l'octet 1 de l'état, comme le fait l'app.
inline uint8_t cmd_left_power(const std::vector<uint8_t> &s) { return s[1] - 1; }  // 0x03 / 0x13
inline uint8_t cmd_left_set(const std::vector<uint8_t> &s) { return s[1] - 2; }    // 0x02 / 0x12

}  // namespace mat365

// Puissance d'émission BLE à +9 dBm (défaut ESP-IDF : +3 dBm) pour la demande de connexion et le lien.
// Aucune trame envoyée au matelas. Hors ESP-IDF (tests hôte) : sans effet.
#if defined(ESP_PLATFORM) && __has_include(<esp_bt.h>)
#include <esp_bt.h>
namespace mat365 {
inline bool ble_tx_power_p9() {
  bool ok = esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_DEFAULT, ESP_PWR_LVL_P9) == ESP_OK;
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_SCAN, ESP_PWR_LVL_P9);
  return ok;
}
}  // namespace mat365
#else
namespace mat365 {
inline bool ble_tx_power_p9() { return false; }
}  // namespace mat365
#endif

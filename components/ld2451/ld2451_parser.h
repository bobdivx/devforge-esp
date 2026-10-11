#pragma once
// Décodeur pur C++ (sans dépendance ESPHome) des trames HLK-LD2451, testable sur PC
// (tests/ld2451/test_parser.cpp). Référence : « HLK-LD2451 Serial communication protocol » V1.03.
//
// Trame de données : F4 F3 F2 F1 | longueur (2 o, petit-boutiste) | données | F8 F7 F6 F5
//   longueur 0  : aucune cible (le radar envoie quand même la trame vide)
//   sinon       : nb_cibles (1 o) | alarme (1 o, 01 = une cible approche) | N × 5 octets :
//                 angle (o - 0x80, degrés) | distance (m, 0-100) | sens (00 approche, 01 s'éloigne)
//                 | vitesse (km/h, 0-120) | SNR (0-255)
// Trame ACK    : FD FC FB FA | longueur (2 o) | (commande | 0x0100) (2 o) | statut (2 o, 0 = OK) | … | 04 03 02 01
#include <cstddef>
#include <cstdint>

namespace esphome {
namespace ld2451 {

static const uint8_t DATA_HEADER[4] = {0xF4, 0xF3, 0xF2, 0xF1};
static const uint8_t DATA_FOOTER[4] = {0xF8, 0xF7, 0xF6, 0xF5};
static const uint8_t CMD_HEADER[4] = {0xFD, 0xFC, 0xFB, 0xFA};
static const uint8_t CMD_FOOTER[4] = {0x04, 0x03, 0x02, 0x01};
static const uint8_t TARGET_BYTES = 5;
static const uint8_t MAX_DECODED_TARGETS = 20;
static const uint16_t MAX_PAYLOAD = 2 + TARGET_BYTES * MAX_DECODED_TARGETS;  // 102 octets

struct Target {
  int8_t angle;         // degrés (négatif = à gauche)
  uint8_t distance;     // mètres
  bool approaching;     // octet de sens == 0x00
  uint8_t speed;        // km/h
  uint8_t snr;
};

struct Frame {
  uint8_t count{0};
  bool alarm{false};  // octet d'alarme : au moins une cible approche
  Target targets[MAX_DECODED_TARGETS];
};

struct Ack {
  uint16_t command{0};   // commande d'origine (sans le bit 0x0100)
  uint16_t status{0xFFFF};
  uint8_t data[8]{0};    // valeur renvoyée après le statut
  uint8_t data_len{0};
};

enum class Event : uint8_t { NONE, DATA, ACK, BAD };

class FrameParser {
 public:
  /// Consomme un octet. Renvoie DATA (frame() valide), ACK (ack() valide), BAD (trame rejetée) ou NONE.
  Event feed(uint8_t b) {
    if (this->pos_ < 4) return this->feed_header_(b);
    if (this->pos_ == 4) {
      this->len_ = b;
      this->pos_++;
      return Event::NONE;
    }
    if (this->pos_ == 5) {
      this->len_ |= uint16_t(b) << 8;
      this->pos_++;
      if (this->len_ > MAX_PAYLOAD) {
        this->reset_();
        return Event::BAD;
      }
      return Event::NONE;
    }
    uint16_t i = this->pos_ - 6;
    if (i < this->len_) {
      this->payload_[i] = b;
      this->pos_++;
      return Event::NONE;
    }
    uint16_t f = i - this->len_;  // index dans le pied de trame
    const uint8_t *footer = this->is_data_ ? DATA_FOOTER : CMD_FOOTER;
    if (b != footer[f]) {
      this->reset_();
      // L'octet fautif peut être le début d'une nouvelle trame.
      this->feed_header_(b);
      return Event::BAD;
    }
    this->pos_++;
    if (f < 3) return Event::NONE;
    bool data = this->is_data_;
    this->reset_();
    return data ? this->decode_data_() : this->decode_ack_();
  }

  const Frame &frame() const { return this->frame_; }
  const Ack &ack() const { return this->ack_; }
  /// Longueur de la dernière trame complète (données utiles).
  uint16_t last_length() const { return this->len_; }

 protected:
  Event feed_header_(uint8_t b) {
    if (this->pos_ == 0) {
      if (b == DATA_HEADER[0]) this->is_data_ = true;
      else if (b == CMD_HEADER[0]) this->is_data_ = false;
      else return Event::NONE;
      this->pos_ = 1;
      return Event::NONE;
    }
    const uint8_t *header = this->is_data_ ? DATA_HEADER : CMD_HEADER;
    if (b == header[this->pos_]) {
      this->pos_++;
      return Event::NONE;
    }
    // Les octets d'en-tête sont tous distincts : il suffit de retester l'octet courant.
    this->pos_ = 0;
    return this->feed_header_(b);
  }

  void reset_() { this->pos_ = 0; }

  Event decode_data_() {
    Frame &fr = this->frame_;
    fr.count = 0;
    fr.alarm = false;
    if (this->len_ == 0) return Event::DATA;  // trame vide = aucune cible
    if (this->len_ < 2 || (this->len_ - 2) % TARGET_BYTES != 0) return Event::BAD;
    uint8_t n = (this->len_ - 2) / TARGET_BYTES;
    // Le compteur annoncé doit correspondre à la longueur ; sinon on garde le plus petit.
    if (this->payload_[0] < n) n = this->payload_[0];
    fr.alarm = this->payload_[1] == 0x01;
    for (uint8_t t = 0; t < n; t++) {
      const uint8_t *p = this->payload_ + 2 + t * TARGET_BYTES;
      fr.targets[t].angle = int8_t(int16_t(p[0]) - 0x80);
      fr.targets[t].distance = p[1];
      fr.targets[t].approaching = p[2] == 0x00;
      fr.targets[t].speed = p[3];
      fr.targets[t].snr = p[4];
    }
    fr.count = n;
    return Event::DATA;
  }

  Event decode_ack_() {
    if (this->len_ < 4) return Event::BAD;
    Ack &a = this->ack_;
    uint16_t word = this->payload_[0] | (uint16_t(this->payload_[1]) << 8);
    if (!(word & 0x0100)) return Event::BAD;  // écho d'une commande, pas un ACK
    a.command = word & ~uint16_t(0x0100);
    a.status = this->payload_[2] | (uint16_t(this->payload_[3]) << 8);
    a.data_len = 0;
    for (uint16_t i = 4; i < this->len_ && a.data_len < sizeof(a.data); i++) a.data[a.data_len++] = this->payload_[i];
    return Event::ACK;
  }

  uint8_t payload_[MAX_PAYLOAD]{0};
  uint16_t pos_{0};
  uint16_t len_{0};
  bool is_data_{true};
  Frame frame_;
  Ack ack_;
};

/// Construit une trame de commande (FD FC FB FA | len | cmd | valeur | 04 03 02 01). Renvoie sa taille.
inline size_t build_command(uint8_t *out, uint16_t command, const uint8_t *value, uint8_t value_len) {
  size_t n = 0;
  for (uint8_t b : CMD_HEADER) out[n++] = b;
  uint16_t len = 2 + value_len;
  out[n++] = len & 0xFF;
  out[n++] = len >> 8;
  out[n++] = command & 0xFF;
  out[n++] = command >> 8;
  for (uint8_t i = 0; i < value_len; i++) out[n++] = value[i];
  for (uint8_t b : CMD_FOOTER) out[n++] = b;
  return n;
}

static const uint16_t CMD_ENABLE_CONFIG = 0x00FF;
static const uint16_t CMD_END_CONFIG = 0x00FE;
static const uint16_t CMD_SET_DETECTION = 0x0002;
static const uint16_t CMD_SET_SENSITIVITY = 0x0003;
static const uint16_t CMD_READ_DETECTION = 0x0012;

}  // namespace ld2451
}  // namespace esphome

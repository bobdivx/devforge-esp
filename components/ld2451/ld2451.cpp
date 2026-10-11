#include "ld2451.h"
#include "esphome/core/log.h"
#include "esphome/core/hal.h"
#include <cmath>
#include <cstdio>

namespace esphome {
namespace ld2451 {

static const char *const TAG = "ld2451";
static const uint32_t REPORT_INTERVAL_MS = 10000;
static const uint32_t SILENCE_MS = 5000;
static const uint32_t ACK_TIMEOUT_MS = 500;
static const uint8_t CFG_ATTEMPTS = 3;
static const uint32_t CFG_RETRY_MS = 60000;
static const size_t MAX_BYTES_PER_LOOP = 512;
static const uint32_t MIN_HOLD_MS = 1500;  // maintien minimal (radar à détection intermittente)

#ifdef USE_SENSOR
/// Publie seulement si la valeur change (NAN = cible absente, comparé comme une valeur).
static void publish_changed(sensor::Sensor *s, float &cache, float v) {
  if (s == nullptr) return;
  bool same = (std::isnan(v) && std::isnan(cache)) || v == cache;
  if (same) return;
  cache = v;
  s->publish_state(v);
}
#endif

static const char *direction_text(uint8_t d) {
  switch (d) {
    case 0: return "s'éloigne seulement";
    case 1: return "approche seulement";
    case 2: return "les deux sens";
    default: return "?";
  }
}

void LD2451Component::setup() {
  uint32_t now = millis();
  this->last_report_ = now;
  this->last_byte_ms_ = now;
  // Profil envoyé dès les premiers octets du radar ; sinon tenté quand même après 3 s
  // (le radar peut recevoir sans que sa sortie TX arrive jusqu'à l'ESP).
  if (this->presence_profile_) this->schedule_profile_(3000);
}

void LD2451Component::dump_config() {
  ESP_LOGCONFIG(TAG, "HLK-LD2451 (DevForge, protocole HLK V1.03)");
  ESP_LOGCONFIG(TAG, "  Profil appliqué au démarrage : %s", YESNO(this->presence_profile_));
  ESP_LOGCONFIG(TAG, "  Publication : au plus toutes les %u ms, au changement ; maintien présence %u ms",
                (unsigned) this->throttle_ms_, (unsigned) this->hold_ms_());
  if (this->presence_profile_) {
    ESP_LOGCONFIG(TAG, "  Portée max : %u m, sens : %s, vitesse min : %u km/h, maintien sans cible : %u s",
                  this->max_distance_, direction_text(this->direction_), this->min_speed_, this->no_target_delay_);
    if (this->set_sensitivity_)
      ESP_LOGCONFIG(TAG, "  Déclenchements : %u, seuil SNR : %u", this->trigger_count_, this->snr_threshold_);
  }
}

void LD2451Component::loop() {
  uint32_t now = millis();
  size_t n = 0;
  while (n < MAX_BYTES_PER_LOOP && this->available() > 0) {
    uint8_t b;
    if (!this->read_byte(&b)) break;
    n++;
    this->last_bytes_[this->last_bytes_pos_] = b;
    this->last_bytes_pos_ = (this->last_bytes_pos_ + 1) % LAST_BYTES;
    switch (this->parser_.feed(b)) {
      case Event::DATA:
        this->frames_ok_++;
        this->window_ok_++;
        this->handle_frame_(this->parser_.frame());
        break;
      case Event::ACK:
        this->frames_ok_++;
        this->window_ok_++;
        this->handle_ack_(this->parser_.ack());
        break;
      case Event::BAD:
        this->frames_bad_++;
        break;
      case Event::NONE:
        break;
    }
  }
  if (n > 0) {
    this->bytes_total_ += n;
    this->window_bytes_ += n;
    this->last_byte_ms_ = now;
    if (this->silent_) {
      this->silent_ = false;
      ESP_LOGI(TAG, "Données UART reçues du radar");
      // Premier contact ou reconnexion (radar rebranché / ré-alimenté) : on (ré)applique le profil.
      if (this->presence_profile_ && this->cfg_state_ == CfgState::IDLE) this->schedule_profile_(500);
    }
  } else if (!this->silent_ && this->cfg_state_ == CfgState::IDLE && now - this->last_byte_ms_ > SILENCE_MS) {
    this->silent_ = true;
    ESP_LOGW(TAG, "Plus aucune donnée du radar depuis %u s (alimentation ou câblage ?)", (unsigned) (SILENCE_MS / 1000));
  }

  // Configuration non bloquante.
  if (this->cfg_state_ == CfgState::WAIT_ACK && (int32_t) (now - this->cfg_deadline_) >= 0) {
    if (++this->cfg_attempt_ < CFG_ATTEMPTS) {
      ESP_LOGW(TAG, "Pas d'ACK du radar (commande 0x%04X), nouvel essai %u/%u", this->cfg_steps_[this->cfg_step_],
               this->cfg_attempt_ + 1, CFG_ATTEMPTS);
      this->cfg_step_ = 0;
      this->cfg_read_count_ = 0;
      this->send_step_();
    } else {
      this->fail_profile_("pas de réponse du radar (fil TX de l'ESP → RX du radar ?)");
    }
  }
  if (this->cfg_pending_ && this->cfg_state_ == CfgState::IDLE && (int32_t) (now - this->cfg_due_) >= 0) {
    this->cfg_pending_ = false;
    this->start_profile_();
  }

  // Présence (maintien) évaluée à chaque tour, cibles publiées au plus une fois par throttle.
  this->update_presence_(now);
  if (now - this->last_publish_ >= this->throttle_ms_) this->publish_targets_(now);

  if (now - this->last_report_ >= REPORT_INTERVAL_MS) {
    this->last_report_ = now;
    this->report_();
  }
}

void LD2451Component::report_() {
  ESP_LOGI(TAG, "ld2451: %u octets (+%u en 10 s), ok=%u, bad=%u, cibles=%d", (unsigned) this->bytes_total_,
           (unsigned) this->window_bytes_, (unsigned) this->frames_ok_, (unsigned) this->frames_bad_,
           this->last_count_ < 0 ? 0 : this->last_count_);
  if (this->window_bytes_ == 0) {
    ESP_LOGW(TAG, "aucune donnée UART : vérifier le câblage TX→RX, le débit et l'alimentation 5 V");
  } else if (this->window_ok_ == 0) {
    ESP_LOGW(TAG, "octets reçus mais aucune trame LD2451 valide (derniers : %s) : débit incorrect (115200 attendu) ou bruit sur la ligne",
             this->last_bytes_hex_().c_str());
  }
  this->window_bytes_ = 0;
  this->window_ok_ = 0;
#ifdef USE_SENSOR
  if (this->bytes_sensor_ != nullptr) this->bytes_sensor_->publish_state(this->bytes_total_);
  if (this->ok_sensor_ != nullptr) this->ok_sensor_->publish_state(this->frames_ok_);
  if (this->bad_sensor_ != nullptr) this->bad_sensor_->publish_state(this->frames_bad_);
#endif
#ifdef USE_TEXT_SENSOR
  if (this->last_bytes_text_ != nullptr) this->last_bytes_text_->publish_state(this->last_bytes_hex_());
#endif
}

std::string LD2451Component::last_bytes_hex_() const {
  if (this->bytes_total_ == 0) return "(aucun)";
  uint8_t count = this->bytes_total_ < LAST_BYTES ? (uint8_t) this->bytes_total_ : LAST_BYTES;
  std::string out;
  out.reserve(count * 3);
  char hex[4];
  for (uint8_t i = 0; i < count; i++) {
    uint8_t idx = (this->last_bytes_pos_ + LAST_BYTES - count + i) % LAST_BYTES;
    snprintf(hex, sizeof(hex), i ? " %02X" : "%02X", this->last_bytes_[idx]);
    out += hex;
  }
  return out;
}

// ─── Configuration (protocole HLK : FD FC FB FA | len | commande | valeur | 04 03 02 01) ──────────

void LD2451Component::schedule_profile_(uint32_t delay_ms) {
  this->cfg_pending_ = true;
  this->cfg_due_ = millis() + delay_ms;
}

void LD2451Component::start_profile_() {
  uint8_t n = 0;
  this->cfg_steps_[n++] = CMD_ENABLE_CONFIG;
  this->cfg_steps_[n++] = CMD_READ_DETECTION;  // réglage actuel (usine ou précédent), pour le journal
  this->cfg_steps_[n++] = CMD_SET_DETECTION;
  if (this->set_sensitivity_) this->cfg_steps_[n++] = CMD_SET_SENSITIVITY;
  this->cfg_steps_[n++] = CMD_READ_DETECTION;  // relecture : preuve que le radar a pris le profil
  this->cfg_steps_[n++] = CMD_END_CONFIG;
  this->cfg_step_count_ = n;
  this->cfg_step_ = 0;
  this->cfg_attempt_ = 0;
  this->cfg_read_count_ = 0;
  ESP_LOGI(TAG, "Envoi du profil : portée %u m, %s, vitesse min %u km/h", this->max_distance_,
           direction_text(this->direction_), this->min_speed_);
  this->send_step_();
}

void LD2451Component::send_step_() {
  uint16_t cmd = this->cfg_steps_[this->cfg_step_];
  uint8_t value[4];
  uint8_t len = 0;
  if (cmd == CMD_ENABLE_CONFIG) {
    value[len++] = 0x01;
    value[len++] = 0x00;
  } else if (cmd == CMD_SET_DETECTION) {
    value[len++] = this->max_distance_;
    value[len++] = this->direction_;
    value[len++] = this->min_speed_;
    value[len++] = this->no_target_delay_;
  } else if (cmd == CMD_SET_SENSITIVITY) {
    value[len++] = this->trigger_count_;
    value[len++] = this->snr_threshold_;
    value[len++] = 0x00;
    value[len++] = 0x00;
  }
  uint8_t frame[16];
  size_t size = build_command(frame, cmd, value, len);
  this->write_array(frame, size);  // pas de flush ni de delay : la boucle n'est jamais bloquée
  this->cfg_state_ = CfgState::WAIT_ACK;
  this->cfg_deadline_ = millis() + ACK_TIMEOUT_MS;
}

void LD2451Component::next_step_() {
  if (++this->cfg_step_ >= this->cfg_step_count_) {
    this->cfg_state_ = CfgState::IDLE;
    this->cfg_done_ = true;
    ESP_LOGI(TAG, "Profil appliqué et confirmé par le radar");
    return;
  }
  this->send_step_();
}

void LD2451Component::fail_profile_(const char *why) {
  uint8_t frame[16];
  size_t size = build_command(frame, CMD_END_CONFIG, nullptr, 0);
  this->write_array(frame, size);  // au cas où le radar serait resté en mode configuration
  this->cfg_state_ = CfgState::IDLE;
  ESP_LOGW(TAG, "Profil non appliqué : %s. Nouvel essai dans %u s", why, (unsigned) (CFG_RETRY_MS / 1000));
  this->set_config_status_(std::string("échec : ") + why);
  this->schedule_profile_(CFG_RETRY_MS);
}

void LD2451Component::handle_ack_(const Ack &ack) {
  if (this->cfg_state_ != CfgState::WAIT_ACK || ack.command != this->cfg_steps_[this->cfg_step_]) {
    ESP_LOGD(TAG, "ACK inattendu : commande 0x%04X, statut %u", ack.command, ack.status);
    return;
  }
  if (ack.status != 0) {
    char why[48];
    snprintf(why, sizeof(why), "commande 0x%04X refusée (statut %u)", ack.command, ack.status);
    this->fail_profile_(why);
    return;
  }
  if (ack.command == CMD_READ_DETECTION && ack.data_len >= 4) {
    char text[96];
    snprintf(text, sizeof(text), "portée %u m, %s, vitesse min %u km/h, maintien %u s", ack.data[0],
             direction_text(ack.data[1]), ack.data[2], ack.data[3]);
    bool after = this->cfg_read_count_++ > 0;
    ESP_LOGI(TAG, "Réglage radar %s : %s", after ? "après" : "avant", text);
    if (after) {
      bool same = ack.data[0] == this->max_distance_ && ack.data[1] == this->direction_ && ack.data[2] == this->min_speed_;
      if (!same) ESP_LOGW(TAG, "Le radar n'a pas gardé le profil demandé");
      this->set_config_status_(std::string(same ? "OK : " : "différent : ") + text);
    }
  }
  this->next_step_();
}

void LD2451Component::set_config_status_(const std::string &text) {
#ifdef USE_TEXT_SENSOR
  if (this->config_text_ != nullptr) this->config_text_->publish_state(text);
#endif
}

// ─── Cibles ─────────────────────────────────────────────────────────────────────────────────

uint32_t LD2451Component::hold_ms_() const {
  uint32_t ms = (uint32_t) this->no_target_delay_ * 1000;
  return ms < MIN_HOLD_MS ? MIN_HOLD_MS : ms;
}

void LD2451Component::set_enabled(bool on) {
  if (on == this->enabled_) return;
  this->enabled_ = on;
  ESP_LOGI(TAG, "Détection %s", on ? "activée" : "coupée : présence forcée à off, rien n'est publié");
  if (!on) {
    // Dernière publication : tout à « rien », puis silence jusqu'à la réactivation.
    this->seen_target_ = false;
    this->seen_approach_ = false;
    for (uint8_t i = 0; i < MAX_TARGETS; i++) this->slot_seen_[i] = 0;
    this->window_count_ = 0;
    uint32_t now = millis();
    this->enabled_ = true;  // le temps de publier l'état « rien »
    this->update_presence_(now);
    this->publish_targets_(now);
    this->enabled_ = false;
  }
}

void LD2451Component::handle_frame_(const Frame &frame) {
  if (!this->enabled_) return;
  uint32_t now = millis();
  int count = frame.count;
  if (count > 0 && this->frames_logged_ < 5) {
    this->frames_logged_++;
    const Target &t = frame.targets[0];
    ESP_LOGI(TAG, "Trame : %d cible(s), alarme=%s ; cible 1 : %d°, %u m, %u km/h, %s, SNR %u", count,
             YESNO(frame.alarm), t.angle, t.distance, t.speed, t.approaching ? "approche" : "s'éloigne", t.snr);
  }
  if (count > this->window_count_) this->window_count_ = count;
  if (count == 0) return;
  this->last_target_ms_ = now;
  this->seen_target_ = true;
  bool approach = frame.alarm;
  for (uint8_t i = 0; i < count && i < MAX_TARGETS; i++) {
    this->slot_[i] = frame.targets[i];
    this->slot_seen_[i] = now;
    if (frame.targets[i].approaching) approach = true;
  }
  // « Cible qui approche » : octet d'alarme du radar OU une cible dont l'octet de sens vaut 00.
  if (approach) {
    this->last_approach_ms_ = now;
    this->seen_approach_ = true;
  }
  this->update_presence_(now);
}

void LD2451Component::update_presence_(uint32_t now) {
  if (!this->enabled_) return;
  uint32_t hold = this->hold_ms_();
  // Hystérésis : vraie dès la première cible, fausse seulement après `hold` sans aucune cible.
  bool present = this->seen_target_ && now - this->last_target_ms_ < hold;
  bool approach = present && this->seen_approach_ && now - this->last_approach_ms_ < hold;
  if (!present) this->seen_target_ = false;
  if (!approach) this->seen_approach_ = false;
  if ((int8_t) present != this->presence_pub_) {
    this->presence_pub_ = present;
    ESP_LOGD(TAG, "Présence : %s", present ? "oui" : "non");
#ifdef USE_BINARY_SENSOR
    if (this->has_target_ != nullptr) this->has_target_->publish_state(present);
#endif
  }
  if ((int8_t) approach != this->approach_pub_) {
    this->approach_pub_ = approach;
#ifdef USE_BINARY_SENSOR
    if (this->approaching_ != nullptr) this->approaching_->publish_state(approach);
#endif
  }
}

void LD2451Component::publish_targets_(uint32_t now) {
  this->last_publish_ = now;
  if (!this->enabled_) return;
  uint32_t hold = this->hold_ms_();
  // Nombre de cibles : maximum vu sur la fenêtre (une trame vide entre deux détections ne fait pas « 0 »).
  int count = this->window_count_ < 0 ? (this->last_count_ < 0 ? -1 : 0) : this->window_count_;
  this->window_count_ = -1;
  if (count >= 0 && count != this->last_count_) ESP_LOGD(TAG, "Cibles : %d", count);
  if (count >= 0) this->last_count_ = count;
#ifdef USE_SENSOR
  if (count >= 0) publish_changed(this->target_count_, this->count_pub_, (float) count);
#endif
  for (uint8_t i = 0; i < MAX_TARGETS; i++) {
    bool on = this->slot_seen_[i] != 0 && now - this->slot_seen_[i] < hold;
    if (!on) this->slot_seen_[i] = 0;
    const Target &t = this->slot_[i];
#ifdef USE_SENSOR
    float x = NAN, y = NAN;
    if (on) {
      float rad = t.angle * (float) M_PI / 180.0f;
      // Repère du radar : x vers la droite (angle positif), y droit devant ; arrondi à 0,1 m.
      x = roundf(t.distance * sinf(rad) * 10.0f) / 10.0f;
      y = roundf(t.distance * cosf(rad) * 10.0f) / 10.0f;
    }
    publish_changed(this->distance_[i], this->dist_pub_[i], on ? (float) t.distance : NAN);
    publish_changed(this->speed_[i], this->speed_pub_[i], on ? (float) t.speed : NAN);
    publish_changed(this->angle_[i], this->angle_pub_[i], on ? (float) t.angle : NAN);
    publish_changed(this->x_[i], this->x_pub_[i], x);
    publish_changed(this->y_[i], this->y_pub_[i], y);
#endif
#ifdef USE_TEXT_SENSOR
    int8_t dir = on ? (t.approaching ? 1 : 0) : -1;
    if (this->direction_text_[i] != nullptr && dir != this->dir_pub_[i]) {
      this->dir_pub_[i] = dir;
      this->direction_text_[i]->publish_state(dir == 1 ? "approche" : dir == 0 ? "s'éloigne" : "aucune");
    }
#endif
  }
}

}  // namespace ld2451
}  // namespace esphome

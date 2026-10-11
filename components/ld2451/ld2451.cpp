#include "ld2451.h"
#include "esphome/core/log.h"
#include "esphome/core/hal.h"
#include <cstring>
#include <cmath>

namespace esphome {
namespace ld2451 {

static const char *const TAG = "ld2451";

void LD2451Component::setup() {
  if (this->presence_profile_) this->apply_presence_profile_();
}

void LD2451Component::dump_config() {
  ESP_LOGCONFIG(TAG, "HLK-LD2451 (DevForge) : profil présence %s", YESNO(this->presence_profile_));
  this->check_uart_settings(115200);
}

void LD2451Component::send_(const uint8_t *data, size_t len) {
  this->write_array(data, len);
  this->flush();
  delay(50);  // NOLINT
}

// Mêmes trames que radarSetPresenceProfile() du firmware maison.
void LD2451Component::apply_presence_profile_() {
  static const uint8_t ENTER[] = {0xFF, 0x00, 0x01, 0x00, 0x00, 0x01, 0x0F, 0x00, 0x11, 0xF0};
  static const uint8_t MAX_DIST[] = {0xFF, 0x00, 0x07, 0x00, 0x02, 0x00, 0x64, 0x6D, 0x0F, 0xD9, 0xF0};
  static const uint8_t DIRECTION[] = {0xFF, 0x00, 0x08, 0x00, 0x01, 0x02, 0x0F, 0x00, 0x0C, 0xF0};
  static const uint8_t MIN_SPEED[] = {0xFF, 0x00, 0x09, 0x00, 0x02, 0x00, 0x00, 0x0B, 0x0F, 0x16, 0xF0};
  static const uint8_t EXIT[] = {0xFF, 0x00, 0x02, 0x00, 0x00, 0x02, 0x0F, 0x00, 0x13, 0xF0};
  this->send_(ENTER, sizeof(ENTER));
  this->send_(MAX_DIST, sizeof(MAX_DIST));
  this->send_(DIRECTION, sizeof(DIRECTION));
  this->send_(MIN_SPEED, sizeof(MIN_SPEED));
  this->send_(EXIT, sizeof(EXIT));
  ESP_LOGI(TAG, "Profil présence appliqué (portée 10 m, deux sens, vitesse min 0)");
}

void LD2451Component::loop() {
  while (this->available() && this->len_ < sizeof(this->buf_)) {
    uint8_t b;
    this->read_byte(&b);
    this->buf_[this->len_++] = b;
  }
  this->parse_();
  if (this->len_ >= sizeof(this->buf_)) this->len_ = 0;
  // Plus de trame depuis 3 s : plus de cible.
  if (this->last_count_ != 0 && this->last_frame_ != 0 && millis() - this->last_frame_ > 3000) {
    this->handle_frame_(nullptr, 0);
  }
}

void LD2451Component::parse_() {
  for (;;) {
    int start = -1;
    for (int i = 0; i + 3 < this->len_; i++) {
      if (this->buf_[i] == 0xF4 && this->buf_[i + 1] == 0xF3 && this->buf_[i + 2] == 0xF2 && this->buf_[i + 3] == 0xF1) {
        start = i;
        break;
      }
    }
    if (start < 0) {
      if (this->len_ > 3) {
        memmove(this->buf_, this->buf_ + this->len_ - 3, 3);
        this->len_ = 3;
      }
      return;
    }
    if (start > 0) {
      memmove(this->buf_, this->buf_ + start, this->len_ - start);
      this->len_ -= start;
    }
    if (this->len_ < 10) return;
    uint16_t len = this->buf_[4] | (this->buf_[5] << 8);
    if (len > 200) {
      this->frames_bad_++;
      this->len_ = 0;
      return;
    }
    uint16_t frame = 6 + len + 4;
    if (this->len_ < frame) return;
    const uint8_t *tail = this->buf_ + 6 + len;
    if (tail[0] != 0xF8 || tail[1] != 0xF7 || tail[2] != 0xF6 || tail[3] != 0xF5) {
      this->frames_bad_++;
      memmove(this->buf_, this->buf_ + 4, this->len_ - 4);
      this->len_ -= 4;
      continue;
    }
    this->frames_ok_++;
    this->last_frame_ = millis();
    this->handle_frame_(this->buf_ + 6, len);
    memmove(this->buf_, this->buf_ + frame, this->len_ - frame);
    this->len_ -= frame;
  }
}

void LD2451Component::handle_frame_(const uint8_t *payload, uint16_t len) {
  // Publication limitée à 5 Hz, sauf changement du nombre de cibles.
  int count = 0;
  float dist[MAX_TARGETS] = {0}, speed[MAX_TARGETS] = {0}, angle[MAX_TARGETS] = {0};
  bool approaching = false;
  for (uint16_t offset = 0; payload != nullptr && offset + 13 <= len && count < 10; offset += 13) {
    const uint8_t *t = payload + offset;
    int16_t x = (int16_t) (t[0] | (t[1] << 8));
    int16_t y = (int16_t) (t[2] | (t[3] << 8));
    int16_t s = (int16_t) (t[4] | (t[5] << 8));
    uint16_t d = t[6] | (t[7] << 8);
    uint8_t dir = t[12];
    if (count < MAX_TARGETS) {
      dist[count] = d / 100.0f;
      speed[count] = s / 100.0f;
      angle[count] = atan2f((float) x, (float) y) * 57.29578f;
    }
    if (dir == 1) approaching = true;
    count++;
  }
  uint32_t now = millis();
  if (count == this->last_count_ && now - this->last_publish_ < 200) return;
  this->last_publish_ = now;
  this->last_count_ = count;
#ifdef USE_SENSOR
  if (this->target_count_ != nullptr) this->target_count_->publish_state(count);
  for (uint8_t i = 0; i < MAX_TARGETS; i++) {
    bool on = i < count;
    if (this->distance_[i] != nullptr) this->distance_[i]->publish_state(on ? dist[i] : NAN);
    if (this->speed_[i] != nullptr) this->speed_[i]->publish_state(on ? speed[i] : NAN);
    if (this->angle_[i] != nullptr) this->angle_[i]->publish_state(on ? angle[i] : NAN);
  }
#endif
#ifdef USE_BINARY_SENSOR
  if (this->has_target_ != nullptr) this->has_target_->publish_state(count > 0);
  if (this->approaching_ != nullptr) this->approaching_->publish_state(approaching);
#endif
}

}  // namespace ld2451
}  // namespace esphome

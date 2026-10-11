#pragma once

#include <string>
#include "esphome/core/component.h"
#include "esphome/components/uart/uart.h"
#ifdef USE_SENSOR
#include "esphome/components/sensor/sensor.h"
#endif
#ifdef USE_BINARY_SENSOR
#include "esphome/components/binary_sensor/binary_sensor.h"
#endif
#ifdef USE_TEXT_SENSOR
#include "esphome/components/text_sensor/text_sensor.h"
#endif
#include "ld2451_parser.h"

namespace esphome {
namespace ld2451 {

static const uint8_t MAX_TARGETS = 3;
static const uint8_t LAST_BYTES = 16;

/// HLK-LD2451 : décodage selon le protocole HLK V1.03 (cibles de 5 octets), configuration
/// non bloquante (commandes FD FC FB FA … 04 03 02 01 avec attente d'ACK) et diagnostic UART.
class LD2451Component : public Component, public uart::UARTDevice {
 public:
  void setup() override;
  void loop() override;
  void dump_config() override;
  float get_setup_priority() const override { return setup_priority::DATA; }

  void set_presence_profile(bool on) { this->presence_profile_ = on; }
  void set_max_distance(uint8_t m) { this->max_distance_ = m; }
  void set_direction(uint8_t d) { this->direction_ = d; }
  void set_min_speed(uint8_t kmh) { this->min_speed_ = kmh; }
  void set_no_target_delay(uint8_t s) { this->no_target_delay_ = s; }
  void set_sensitivity(uint8_t trigger_count, uint8_t snr_threshold) {
    this->trigger_count_ = trigger_count;
    this->snr_threshold_ = snr_threshold;
    this->set_sensitivity_ = true;
  }
  /// Force une nouvelle application du profil (ex. depuis une lambda ou un bouton).
  void apply_profile() { this->schedule_profile_(0); }

#ifdef USE_SENSOR
  void set_target_count_sensor(sensor::Sensor *s) { this->target_count_ = s; }
  void set_distance_sensor(uint8_t i, sensor::Sensor *s) { if (i < MAX_TARGETS) this->distance_[i] = s; }
  void set_speed_sensor(uint8_t i, sensor::Sensor *s) { if (i < MAX_TARGETS) this->speed_[i] = s; }
  void set_angle_sensor(uint8_t i, sensor::Sensor *s) { if (i < MAX_TARGETS) this->angle_[i] = s; }
  void set_bytes_received_sensor(sensor::Sensor *s) { this->bytes_sensor_ = s; }
  void set_frames_valid_sensor(sensor::Sensor *s) { this->ok_sensor_ = s; }
  void set_frames_invalid_sensor(sensor::Sensor *s) { this->bad_sensor_ = s; }
#endif
#ifdef USE_BINARY_SENSOR
  void set_has_target_binary_sensor(binary_sensor::BinarySensor *s) { this->has_target_ = s; }
  void set_approaching_binary_sensor(binary_sensor::BinarySensor *s) { this->approaching_ = s; }
#endif
#ifdef USE_TEXT_SENSOR
  void set_last_bytes_text_sensor(text_sensor::TextSensor *s) { this->last_bytes_text_ = s; }
  void set_radar_config_text_sensor(text_sensor::TextSensor *s) { this->config_text_ = s; }
#endif

 protected:
  enum class CfgState : uint8_t { IDLE, WAIT_ACK };

  void handle_frame_(const Frame *frame);
  void handle_ack_(const Ack &ack);
  void schedule_profile_(uint32_t delay_ms);
  void start_profile_();
  void send_step_();
  void next_step_();
  void fail_profile_(const char *why);
  void report_();
  void set_config_status_(const std::string &text);
  std::string last_bytes_hex_() const;

  FrameParser parser_;
  // Réglages (défauts : détection de personnes, comme le firmware maison).
  bool presence_profile_{true};
  uint8_t max_distance_{100};
  uint8_t direction_{2};  // 0 = s'éloigne, 1 = approche, 2 = les deux
  uint8_t min_speed_{0};
  uint8_t no_target_delay_{5};
  bool set_sensitivity_{false};
  uint8_t trigger_count_{1};
  uint8_t snr_threshold_{0};

  // Séquence de configuration non bloquante.
  CfgState cfg_state_{CfgState::IDLE};
  uint16_t cfg_steps_[6]{0};
  uint8_t cfg_step_count_{0};
  uint8_t cfg_step_{0};
  uint8_t cfg_attempt_{0};
  uint32_t cfg_deadline_{0};
  uint32_t cfg_due_{0};
  bool cfg_pending_{false};
  bool cfg_done_{false};
  uint8_t cfg_read_count_{0};

  // Diagnostic.
  uint32_t bytes_total_{0};
  uint32_t frames_ok_{0};
  uint32_t frames_bad_{0};
  uint32_t window_bytes_{0};
  uint32_t window_ok_{0};
  uint32_t last_report_{0};
  uint32_t last_byte_ms_{0};
  bool silent_{true};
  uint8_t last_bytes_[LAST_BYTES]{0};
  uint8_t last_bytes_pos_{0};
  uint8_t frames_logged_{0};

  // Publication des cibles.
  uint32_t last_publish_{0};
  uint32_t last_frame_{0};
  int last_count_{-1};

#ifdef USE_SENSOR
  sensor::Sensor *target_count_{nullptr};
  sensor::Sensor *distance_[MAX_TARGETS]{nullptr};
  sensor::Sensor *speed_[MAX_TARGETS]{nullptr};
  sensor::Sensor *angle_[MAX_TARGETS]{nullptr};
  sensor::Sensor *bytes_sensor_{nullptr};
  sensor::Sensor *ok_sensor_{nullptr};
  sensor::Sensor *bad_sensor_{nullptr};
#endif
#ifdef USE_BINARY_SENSOR
  binary_sensor::BinarySensor *has_target_{nullptr};
  binary_sensor::BinarySensor *approaching_{nullptr};
#endif
#ifdef USE_TEXT_SENSOR
  text_sensor::TextSensor *last_bytes_text_{nullptr};
  text_sensor::TextSensor *config_text_{nullptr};
#endif
};

}  // namespace ld2451
}  // namespace esphome

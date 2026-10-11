#pragma once

#include "esphome/core/component.h"
#include "esphome/components/uart/uart.h"
#ifdef USE_SENSOR
#include "esphome/components/sensor/sensor.h"
#endif
#ifdef USE_BINARY_SENSOR
#include "esphome/components/binary_sensor/binary_sensor.h"
#endif

namespace esphome {
namespace ld2451 {

static const uint8_t MAX_TARGETS = 3;

/// HLK-LD2451 : décodage repris du firmware DevForge (dfesp.ino, parseLd2451).
class LD2451Component : public Component, public uart::UARTDevice {
 public:
  void setup() override;
  void loop() override;
  void dump_config() override;
  float get_setup_priority() const override { return setup_priority::DATA; }

  void set_presence_profile(bool on) { this->presence_profile_ = on; }
#ifdef USE_SENSOR
  void set_target_count_sensor(sensor::Sensor *s) { this->target_count_ = s; }
  void set_distance_sensor(uint8_t i, sensor::Sensor *s) { if (i < MAX_TARGETS) this->distance_[i] = s; }
  void set_speed_sensor(uint8_t i, sensor::Sensor *s) { if (i < MAX_TARGETS) this->speed_[i] = s; }
  void set_angle_sensor(uint8_t i, sensor::Sensor *s) { if (i < MAX_TARGETS) this->angle_[i] = s; }
#endif
#ifdef USE_BINARY_SENSOR
  void set_has_target_binary_sensor(binary_sensor::BinarySensor *s) { this->has_target_ = s; }
  void set_approaching_binary_sensor(binary_sensor::BinarySensor *s) { this->approaching_ = s; }
#endif

 protected:
  void parse_();
  void handle_frame_(const uint8_t *payload, uint16_t len);
  void apply_presence_profile_();
  void send_(const uint8_t *data, size_t len);

  bool presence_profile_{true};
  uint8_t buf_[256];
  uint16_t len_{0};
  uint32_t last_publish_{0};
  uint32_t last_frame_{0};
  uint32_t frames_ok_{0};
  uint32_t frames_bad_{0};
  int last_count_{-1};
#ifdef USE_SENSOR
  sensor::Sensor *target_count_{nullptr};
  sensor::Sensor *distance_[MAX_TARGETS]{nullptr};
  sensor::Sensor *speed_[MAX_TARGETS]{nullptr};
  sensor::Sensor *angle_[MAX_TARGETS]{nullptr};
#endif
#ifdef USE_BINARY_SENSOR
  binary_sensor::BinarySensor *has_target_{nullptr};
  binary_sensor::BinarySensor *approaching_{nullptr};
#endif
};

}  // namespace ld2451
}  // namespace esphome

#pragma once
// Bouchons minimaux d'ESPHome pour compiler components/ld2451 sur PC (tests uniquement).
#include <cstdint>
namespace esphome {
namespace setup_priority { static const float DATA = 600.0f; }
class Component {
 public:
  virtual ~Component() = default;
  virtual void setup() {}
  virtual void loop() {}
  virtual void dump_config() {}
  virtual float get_setup_priority() const { return 0; }
};
inline const char *yesno(bool b) { return b ? "YES" : "NO"; }
#define YESNO(b) ::esphome::yesno(b)
}  // namespace esphome

#pragma once
#include <cstdint>
namespace esphome {
extern uint32_t g_fake_millis;
inline uint32_t millis() { return g_fake_millis; }
}  // namespace esphome

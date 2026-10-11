#pragma once
namespace esphome { namespace binary_sensor {
class BinarySensor { public: void publish_state(bool v) { state = v; has_state = true; } bool state{false}; bool has_state{false}; };
} }

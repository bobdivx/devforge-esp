#pragma once
#include <cmath>
namespace esphome { namespace sensor {
class Sensor { public: void publish_state(float v) { state = v; count++; } float state{NAN}; int count{0}; };
} }

#pragma once
#include <cstddef>
#include <cstdint>
#include <deque>
#include <vector>
namespace esphome {
namespace uart {
/// UART factice : rx = octets « envoyés par le radar », tx = octets écrits par le composant.
class UARTDevice {
 public:
  int available() { return (int) this->rx.size(); }
  bool read_byte(uint8_t *b) {
    if (this->rx.empty()) return false;
    *b = this->rx.front();
    this->rx.pop_front();
    return true;
  }
  void write_array(const uint8_t *d, size_t n) { this->tx.insert(this->tx.end(), d, d + n); }
  void flush() {}
  std::deque<uint8_t> rx;
  std::vector<uint8_t> tx;
};
}  // namespace uart
}  // namespace esphome

#pragma once
#include <cstdio>
#include <string>
#include <vector>
namespace esphome {
extern std::vector<std::string> g_logs;
#pragma GCC diagnostic ignored "-Wformat-security"
#pragma GCC diagnostic ignored "-Wformat-nonliteral"
template<typename... Args> void fake_log(char lvl, const char *tag, const char *fmt, Args... args) {
  char buf[512];
  int n = snprintf(buf, sizeof(buf), "[%c][%s] ", lvl, tag);
  snprintf(buf + n, sizeof(buf) - n, fmt, args...);
  g_logs.emplace_back(buf);
  if (getenv("LD2451_VERBOSE")) puts(buf);
}
}  // namespace esphome
#define ESP_LOGE(tag, ...) ::esphome::fake_log('E', tag, __VA_ARGS__)
#define ESP_LOGW(tag, ...) ::esphome::fake_log('W', tag, __VA_ARGS__)
#define ESP_LOGI(tag, ...) ::esphome::fake_log('I', tag, __VA_ARGS__)
#define ESP_LOGD(tag, ...) ::esphome::fake_log('D', tag, __VA_ARGS__)
#define ESP_LOGV(tag, ...) ::esphome::fake_log('V', tag, __VA_ARGS__)
#define ESP_LOGCONFIG(tag, ...) ::esphome::fake_log('C', tag, __VA_ARGS__)

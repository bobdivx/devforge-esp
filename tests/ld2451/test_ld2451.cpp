// Tests PC du composant ESPHome components/ld2451 : décodeur + composant complet sur un faux UART.
//   tests/ld2451/run.sh   (ou : c++ -std=c++17 -Istubs -I../../components/ld2451 test_ld2451.cpp ../../components/ld2451/ld2451.cpp)
// Trames tirées du protocole HLK-LD2451 V1.03 (exemples officiels) et du flux réel du radar.
#include <cassert>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>
#include "ld2451.h"

namespace esphome {
uint32_t g_fake_millis = 0;
std::vector<std::string> g_logs;
}  // namespace esphome

using namespace esphome;
using namespace esphome::ld2451;
using Bytes = std::vector<uint8_t>;

static int failures = 0;
#define CHECK(cond)                                                    \
  do {                                                                 \
    if (!(cond)) {                                                     \
      printf("  ÉCHEC %s:%d : %s\n", __FILE__, __LINE__, #cond);       \
      failures++;                                                      \
    }                                                                  \
  } while (0)

// Exemple officiel du protocole (§1.3.1) : 3 cibles.
static const Bytes DOC_FRAME = {0xF4, 0xF3, 0xF2, 0xF1, 0x11, 0x00, 0x03, 0x01, 0x8A, 0x28, 0x00, 0x3C,
                                0x15, 0x8A, 0x1E, 0x01, 0x3C, 0x0F, 0x76, 0x5F, 0x00, 0x3C, 0x0F, 0xF8,
                                0xF7, 0xF6, 0xF5};
// Trame « aucune cible » (le radar l'envoie en continu).
static const Bytes EMPTY_FRAME = {0xF4, 0xF3, 0xF2, 0xF1, 0x00, 0x00, 0xF8, 0xF7, 0xF6, 0xF5};
// Une personne à 3 m, -5°, qui s'approche à 4 km/h, SNR 40 ; alarme « cible qui approche ».
static const Bytes PERSON_FRAME = {0xF4, 0xF3, 0xF2, 0xF1, 0x07, 0x00, 0x01, 0x01, 0x7B, 0x03,
                                   0x00, 0x04, 0x28, 0xF8, 0xF7, 0xF6, 0xF5};

// Une voiture à 12 m, +20°, qui s'éloigne à 18 km/h ; alarme 0.
static const Bytes AWAY_FRAME = {0xF4, 0xF3, 0xF2, 0xF1, 0x07, 0x00, 0x01, 0x00, 0x94, 0x0C,
                                 0x01, 0x12, 0x30, 0xF8, 0xF7, 0xF6, 0xF5};
// Cible qui approche selon l'octet de sens (00) alors que l'octet d'alarme vaut 0.
static const Bytes APPROACH_NO_ALARM = {0xF4, 0xF3, 0xF2, 0xF1, 0x07, 0x00, 0x01, 0x00, 0x80, 0x08,
                                        0x00, 0x0A, 0x30, 0xF8, 0xF7, 0xF6, 0xF5};

static std::vector<Event> feed_all(FrameParser &p, const Bytes &b, int *data = nullptr) {
  std::vector<Event> ev;
  for (uint8_t x : b) {
    Event e = p.feed(x);
    if (e != Event::NONE) ev.push_back(e);
    if (e == Event::DATA && data) (*data)++;
  }
  return ev;
}

/// Ancien décodage (cibles de 13 octets, x/y int16, copié de dfesp.ino) : sert à montrer le bug.
static int old_parser_count(const Bytes &frame) {
  uint16_t len = frame[4] | (frame[5] << 8);
  int count = 0;
  for (uint16_t off = 0; off + 13 <= len; off += 13) count++;
  return count;
}

static void test_parser() {
  puts("Décodeur : exemple officiel HLK (3 cibles)");
  FrameParser p;
  auto ev = feed_all(p, DOC_FRAME);
  CHECK(ev.size() == 1 && ev[0] == Event::DATA);
  const Frame &f = p.frame();
  CHECK(f.count == 3);
  CHECK(f.alarm == true);
  CHECK(f.targets[0].angle == 10 && f.targets[0].distance == 40 && f.targets[0].speed == 60 && f.targets[0].snr == 0x15);
  CHECK(f.targets[0].approaching == true);
  CHECK(f.targets[1].angle == 10 && f.targets[1].distance == 30 && f.targets[1].approaching == false && f.targets[1].snr == 0x0F);
  CHECK(f.targets[2].angle == -10 && f.targets[2].distance == 95 && f.targets[2].speed == 60);

  puts("Décodeur : trame vide = 0 cible");
  ev = feed_all(p, EMPTY_FRAME);
  CHECK(ev.size() == 1 && ev[0] == Event::DATA && p.frame().count == 0);

  puts("Décodeur : bruit, trame coupée en morceaux, en-tête répété");
  Bytes noisy = {0x00, 0xF4, 0x55, 0xF4, 0xF4, 0xF3, 0x12};
  noisy.insert(noisy.end(), PERSON_FRAME.begin(), PERSON_FRAME.end());
  int data = 0;
  ev = feed_all(p, noisy, &data);
  CHECK(data == 1);
  CHECK(p.frame().count == 1 && p.frame().targets[0].angle == -5 && p.frame().targets[0].distance == 3 &&
        p.frame().targets[0].speed == 4 && p.frame().targets[0].approaching);

  puts("Décodeur : pied de trame corrompu → BAD puis resynchronisation");
  Bytes bad = PERSON_FRAME;
  bad[bad.size() - 2] = 0x00;
  bad.insert(bad.end(), DOC_FRAME.begin(), DOC_FRAME.end());
  data = 0;
  ev = feed_all(p, bad, &data);
  CHECK(ev.size() == 2 && ev[0] == Event::BAD && ev[1] == Event::DATA && p.frame().count == 3);

  puts("Décodeur : longueur incohérente (3 octets) → BAD ; longueur énorme → BAD");
  ev = feed_all(p, {0xF4, 0xF3, 0xF2, 0xF1, 0x03, 0x00, 0x01, 0x00, 0x80, 0xF8, 0xF7, 0xF6, 0xF5});
  CHECK(ev.size() == 1 && ev[0] == Event::BAD);
  ev = feed_all(p, {0xF4, 0xF3, 0xF2, 0xF1, 0xFF, 0x7F});
  CHECK(ev.size() == 1 && ev[0] == Event::BAD);
  ev = feed_all(p, EMPTY_FRAME);
  CHECK(ev.size() == 1 && ev[0] == Event::DATA);

  puts("Décodeur : ACK officiels (activation, lecture des paramètres)");
  ev = feed_all(p, {0xFD, 0xFC, 0xFB, 0xFA, 0x08, 0x00, 0xFF, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x04, 0x03, 0x02, 0x01});
  CHECK(ev.size() == 1 && ev[0] == Event::ACK && p.ack().command == 0x00FF && p.ack().status == 0);
  ev = feed_all(p, {0xFD, 0xFC, 0xFB, 0xFA, 0x08, 0x00, 0x12, 0x01, 0x00, 0x00, 0x64, 0x01, 0x05, 0x02, 0x04, 0x03, 0x02, 0x01});
  CHECK(ev.size() == 1 && ev[0] == Event::ACK && p.ack().command == 0x0012 && p.ack().data_len == 4 && p.ack().data[0] == 0x64 &&
        p.ack().data[3] == 0x02);

  puts("Commandes : octets identiques aux exemples du protocole");
  uint8_t out[16];
  const uint8_t en_val[] = {0x01, 0x00};
  size_t n = build_command(out, CMD_ENABLE_CONFIG, en_val, 2);
  CHECK(Bytes(out, out + n) == Bytes({0xFD, 0xFC, 0xFB, 0xFA, 0x04, 0x00, 0xFF, 0x00, 0x01, 0x00, 0x04, 0x03, 0x02, 0x01}));
  n = build_command(out, CMD_END_CONFIG, nullptr, 0);
  CHECK(Bytes(out, out + n) == Bytes({0xFD, 0xFC, 0xFB, 0xFA, 0x02, 0x00, 0xFE, 0x00, 0x04, 0x03, 0x02, 0x01}));
  const uint8_t det[] = {0x64, 0x01, 0x05, 0x02};
  n = build_command(out, CMD_SET_DETECTION, det, 4);
  CHECK(Bytes(out, out + n) == Bytes({0xFD, 0xFC, 0xFB, 0xFA, 0x06, 0x00, 0x02, 0x00, 0x64, 0x01, 0x05, 0x02, 0x04, 0x03, 0x02, 0x01}));

  puts("Régression : l'ancien décodage (13 octets/cible) voyait 0 cible pour 1 ou 2 personnes");
  CHECK(old_parser_count(PERSON_FRAME) == 0);
  CHECK(old_parser_count(DOC_FRAME) == 1);  // 3 cibles réelles → 1 cible fantaisiste
}

// ─── Faux radar : répond aux commandes avec les ACK du protocole ────────────────────────────
struct FakeRadar {
  uint8_t params[4] = {0x64, 0x01, 0x05, 0x02};  // réglage « usine » supposé : approche seule, 5 km/h min
  bool config_mode = false;
  bool answers = true;
  std::vector<uint16_t> commands;
  size_t consumed = 0;

  void process(uart::UARTDevice &u) {
    auto &tx = u.tx;
    while (consumed + 12 <= tx.size()) {
      if (!(tx[consumed] == 0xFD && tx[consumed + 1] == 0xFC && tx[consumed + 2] == 0xFB && tx[consumed + 3] == 0xFA)) {
        consumed++;
        continue;
      }
      uint16_t len = tx[consumed + 4] | (tx[consumed + 5] << 8);
      size_t total = 6 + len + 4;
      if (consumed + total > tx.size()) return;
      uint16_t cmd = tx[consumed + 6] | (tx[consumed + 7] << 8);
      const uint8_t *val = &tx[consumed + 8];
      commands.push_back(cmd);
      consumed += total;
      if (!answers) continue;
      Bytes ret = {0x00, 0x00};
      if (cmd == CMD_ENABLE_CONFIG) {
        config_mode = true;
        ret.insert(ret.end(), {0x01, 0x00, 0x40, 0x00});
      } else if (cmd == CMD_END_CONFIG) {
        config_mode = false;
      } else if (!config_mode) {
        ret = {0x01, 0x00};  // refus hors mode configuration
      } else if (cmd == CMD_SET_DETECTION) {
        memcpy(params, val, 4);
      } else if (cmd == CMD_READ_DETECTION) {
        ret.insert(ret.end(), params, params + 4);
      }
      Bytes ack = {0xFD, 0xFC, 0xFB, 0xFA, (uint8_t) (2 + ret.size()), 0x00, (uint8_t) (cmd & 0xFF), (uint8_t) ((cmd >> 8) | 0x01)};
      ack.insert(ack.end(), ret.begin(), ret.end());
      ack.insert(ack.end(), {0x04, 0x03, 0x02, 0x01});
      u.rx.insert(u.rx.end(), ack.begin(), ack.end());
    }
  }
};

struct Rig {
  LD2451Component comp;
  FakeRadar radar;
  sensor::Sensor count, dist, speed, angle, x, y, bytes, ok, bad, dist5;
  binary_sensor::BinarySensor presence, approaching;
  text_sensor::TextSensor last, cfg, dir;
  Rig() {
    comp.set_x_sensor(0, &x);
    comp.set_y_sensor(0, &y);
    comp.set_distance_sensor(4, &dist5);
    comp.set_direction_text_sensor(0, &dir);
    comp.set_target_count_sensor(&count);
    comp.set_distance_sensor(0, &dist);
    comp.set_speed_sensor(0, &speed);
    comp.set_angle_sensor(0, &angle);
    comp.set_bytes_received_sensor(&bytes);
    comp.set_frames_valid_sensor(&ok);
    comp.set_frames_invalid_sensor(&bad);
    comp.set_has_target_binary_sensor(&presence);
    comp.set_approaching_binary_sensor(&approaching);
    comp.set_last_bytes_text_sensor(&last);
    comp.set_radar_config_text_sensor(&cfg);
  }
  /// Avance le temps par pas de 10 ms ; le radar envoie `frame` toutes les 100 ms (sauf en mode config).
  void run(uint32_t ms, const Bytes *frame, const Bytes *alt = nullptr) {
    for (uint32_t t = 0; t < ms; t += 10) {
      g_fake_millis += 10;
      const Bytes *f = (alt && (g_fake_millis / 100) % 2) ? alt : frame;
      if (f && !radar.config_mode && g_fake_millis % 100 == 0) comp.rx.insert(comp.rx.end(), f->begin(), f->end());
      comp.loop();
      radar.process(comp);
    }
  }
};

static bool logged(const char *needle) {
  for (auto &l : g_logs)
    if (l.find(needle) != std::string::npos) return true;
  return false;
}

static int count_cmd(const FakeRadar &r, uint16_t cmd) {
  int n = 0;
  for (uint16_t c : r.commands) n += c == cmd;
  return n;
}

static void test_component_ok() {
  puts("Composant : profil envoyé au premier contact, ACK vérifiés, relecture OK");
  g_logs.clear();
  g_fake_millis = 1000;
  Rig rig;
  rig.comp.setup();
  rig.run(2000, &EMPTY_FRAME);
  CHECK(rig.radar.commands.size() >= 5);
  CHECK(rig.radar.commands[0] == CMD_ENABLE_CONFIG && rig.radar.commands[1] == CMD_READ_DETECTION &&
        rig.radar.commands[2] == CMD_SET_DETECTION && rig.radar.commands[3] == CMD_READ_DETECTION &&
        rig.radar.commands[4] == CMD_END_CONFIG);
  CHECK(rig.radar.params[0] == 100 && rig.radar.params[1] == 2 && rig.radar.params[2] == 0 && rig.radar.params[3] == 5);
  CHECK(!rig.radar.config_mode);
  CHECK(rig.cfg.state.rfind("OK : portée 100 m, les deux sens, vitesse min 0 km/h", 0) == 0);
  CHECK(logged("Réglage radar avant : portée 100 m, approche seulement, vitesse min 5 km/h"));
  CHECK(rig.count.state == 0 && rig.presence.has_state && !rig.presence.state);

  puts("Composant : une personne détectée → présence, distance, vitesse, angle");
  rig.run(1000, &PERSON_FRAME);
  CHECK(rig.count.state == 1 && rig.presence.state && rig.approaching.state);
  CHECK(rig.dist.state == 3 && rig.speed.state == 4 && rig.angle.state == -5);
  CHECK(std::fabs(rig.x.state - -0.3f) < 0.01f && std::fabs(rig.y.state - 3.0f) < 0.01f && rig.dir.state == "approche");
  CHECK(std::isnan(rig.dist5.state));
  rig.run(600, &DOC_FRAME);
  CHECK(rig.count.state == 3 && rig.dist.state == 40 && rig.angle.state == 10 && rig.speed.state == 60);

  puts("Composant : résumé toutes les 10 s et capteurs de diagnostic");
  rig.run(10000, &EMPTY_FRAME);
  CHECK(logged("ld2451: ") && logged(", ok=") && logged(", bad=0"));
  CHECK(rig.bytes.state > 0 && rig.ok.state > 100 && rig.bad.state == 0);
  CHECK(rig.last.state == "F8 F7 F6 F5 F4 F3 F2 F1 00 00 F8 F7 F6 F5" || rig.last.state.size() == 16 * 3 - 1);
  CHECK(!logged("aucune donnée UART"));
  CHECK(!std::isnan(rig.count.state) && rig.count.state == 0 && !rig.presence.state);

  puts("Composant : radar coupé puis rebranché → avertissement puis profil réappliqué");
  int enables = count_cmd(rig.radar, CMD_ENABLE_CONFIG);
  rig.radar.params[1] = 1;  // le radar a « oublié » le réglage
  rig.run(6000, nullptr);
  CHECK(logged("Plus aucune donnée du radar"));
  rig.run(2000, &EMPTY_FRAME);
  CHECK(count_cmd(rig.radar, CMD_ENABLE_CONFIG) == enables + 1);
  CHECK(rig.radar.params[1] == 2);
}

static void test_component_silent() {
  puts("Composant : aucun octet → WARNING câblage, profil abandonné proprement puis réessayé");
  g_logs.clear();
  g_fake_millis = 5000;
  Rig rig;
  rig.radar.answers = false;
  rig.comp.setup();
  rig.run(10500, nullptr);
  CHECK(logged("aucune donnée UART : vérifier le câblage TX→RX, le débit et l'alimentation 5 V"));
  CHECK(logged("ld2451: 0 octets"));
  CHECK(logged("Profil non appliqué : pas de réponse du radar"));
  CHECK(rig.radar.commands.back() == CMD_END_CONFIG);
  CHECK(rig.cfg.state.rfind("échec", 0) == 0);
  CHECK(rig.bytes.state == 0 && rig.last.state == "(aucun)");
}

static void test_component_noise() {
  puts("Composant : octets sans trame valide (mauvais débit) → WARNING dédié");
  g_logs.clear();
  g_fake_millis = 9000;
  Rig rig;
  rig.comp.set_presence_profile(false);
  rig.comp.setup();
  static const Bytes NOISE = {0x00, 0xFF, 0x13, 0x7E, 0x80, 0x00, 0xE0, 0x1C};
  rig.run(10500, &NOISE);
  CHECK(logged("octets reçus mais aucune trame LD2451 valide"));
  CHECK(rig.radar.commands.empty());
}

static void test_presence_hold() {
  puts("Présence : détection intermittente (1 trame sur 2 vide) → présence et cible tenues, pas de clignotement");
  g_logs.clear();
  g_fake_millis = 20000;
  Rig rig;
  rig.comp.set_presence_profile(false);
  rig.comp.setup();
  rig.run(1000, &EMPTY_FRAME);
  CHECK(rig.presence.has_state && !rig.presence.state && rig.count.state == 0);
  int dist_pubs = rig.dist.count;
  rig.run(1000, &AWAY_FRAME);
  bool always = true, never_nan = true;
  for (int k = 0; k < 100; k++) {
    rig.run(100, &AWAY_FRAME, &EMPTY_FRAME);
    always = always && rig.presence.state;
    never_nan = never_nan && !std::isnan(rig.dist.state);
  }
  CHECK(always && never_nan);
  CHECK(rig.count.state == 1);
  CHECK(!rig.approaching.state && rig.dir.state == "s'éloigne");
  CHECK(rig.dist.state == 12 && rig.speed.state == 18 && rig.angle.state == 20);
  CHECK(std::fabs(rig.x.state - 4.1f) < 0.01f && std::fabs(rig.y.state - 11.3f) < 0.01f);
  // Mise à jour seulement au changement : 11 s de trames → une poignée de publications, pas 110.
  CHECK(rig.dist.count - dist_pubs <= 3);

  puts("Présence : maintien no_target_delay (5 s) puis retour à « rien », cibles à « — » au même moment");
  rig.run(4500, &EMPTY_FRAME);
  CHECK(rig.presence.state && rig.dist.state == 12);
  rig.run(1000, &EMPTY_FRAME);
  CHECK(!rig.presence.state && std::isnan(rig.dist.state) && rig.count.state == 0 && rig.dir.state == "aucune");

  puts("Approche : octet de sens 00 suffit, même avec l'octet d'alarme à 0");
  rig.run(600, &APPROACH_NO_ALARM);
  CHECK(rig.presence.state && rig.approaching.state);

  puts("Délai sans cible modifié en direct (2 s)");
  rig.comp.set_no_target_delay(2);
  rig.run(2200, &EMPTY_FRAME);
  CHECK(!rig.presence.state && !rig.approaching.state);

  puts("Détection coupée : présence forcée à off, plus aucune publication ; réactivée : reprise");
  rig.run(600, &PERSON_FRAME);
  CHECK(rig.presence.state);
  rig.comp.set_enabled(false);
  CHECK(!rig.presence.state && !rig.approaching.state && rig.count.state == 0 && std::isnan(rig.dist.state));
  int pubs = rig.count.count + rig.dist.count;
  rig.run(3000, &PERSON_FRAME);
  CHECK(!rig.presence.state && rig.count.count + rig.dist.count == pubs);
  rig.comp.set_enabled(true);
  rig.run(600, &PERSON_FRAME);
  CHECK(rig.presence.state && rig.count.state == 1 && rig.dist.state == 3);

  puts("Profil modifié en direct (number/select) → renvoyé au radar une seule fois");
  int sets = count_cmd(rig.radar, CMD_SET_DETECTION);
  rig.comp.set_max_distance(40);
  rig.comp.update_profile();
  rig.comp.set_direction(1);
  rig.comp.update_profile();
  rig.run(1500, &PERSON_FRAME);
  CHECK(count_cmd(rig.radar, CMD_SET_DETECTION) == sets + 1);
  CHECK(rig.radar.params[0] == 40 && rig.radar.params[1] == 1 && rig.radar.params[3] == 2);
}

int main() {
  test_parser();
  test_component_ok();
  test_component_silent();
  test_component_noise();
  test_presence_hold();
  if (failures) {
    printf("%d échec(s)\n", failures);
    return 1;
  }
  puts("Tous les tests LD2451 passent.");
  return 0;
}

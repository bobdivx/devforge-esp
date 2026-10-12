#!/usr/bin/env node
/**
 * Dépannage : génération du YAML de diagnostic (radar51 + 3 appareils du catalogue), corrections
 * du YAML normal et règles de la checklist. `esphome config` sur les YAML de diagnostic si
 * ESPHOME_BIN est défini.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadWebLib } from "./test-lib/load-web-lib.mjs";

const diag = await loadWebLib("diagnostic-yaml");
const rules = await loadWebLib("troubleshoot");
const updates = await loadWebLib("yaml-updates");
const modelLib = await loadWebLib("esphome-model");
const yamlLib = await loadWebLib("esphome-yaml");
const engine = await loadWebLib("pin-engine");

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`❌ ${name}\n   ${err?.stack || err}`);
  }
}

const radar51 = updates.applyUpdates(readFileSync(new URL("./test-lib/fixtures/radar51-v1.yaml", import.meta.url), "utf8"));
const catalog = JSON.parse(readFileSync(new URL("../data/esphome-catalog.json", import.meta.url), "utf8")).devices;
/** Catalogue ancien format : « ota: » sans plateforme (exigée depuis ESPHome 2024.6). */
const modern = (y) => y.replace(/^ota:\n((?:  .*\n?)*)/m, (_m, body) => "ota:\n  - platform: esphome\n" + body.split("\n").filter(Boolean).map((l) => "  " + l).join("\n") + "\n");
const CATALOG = ["KinCony-KC868-A8", "KinCony-AIO", "ESP32-Multiboard"];
const catalogYaml = Object.fromEntries(CATALOG.map((slug) => [slug, modern(catalog.find((d) => d.slug === slug).yaml_content)]));

await test("Diagnostic radar51 : UART en écoute seule sur 17 et 16, rotation des débits, LD2451 retiré", () => {
  const plan = diag.generateDiagnosticYaml(radar51, { baseVersion: 3 });
  const y = plan.yaml;
  assert.ok(diag.isDiagnosticYaml(y));
  assert.match(y, /base : version 3/);
  assert.deepEqual({ rx: plan.uart.rx, tx: plan.uart.tx, baud: plan.uart.baud }, { rx: 17, tx: 16, baud: 115200 });
  assert.deepEqual(plan.uart.bauds, [115200, 9600, 256000]);
  assert.match(y, /- id: diag_uart_a\n    rx_pin: GPIO17\n    baud_rate: 115200\n    rx_buffer_size: 1024\n    debug:\n      direction: BOTH/);
  assert.match(y, /- id: diag_uart_b\n    rx_pin: GPIO16/);
  assert.doesNotMatch(y, /tx_pin/, "aucune broche pilotée");
  assert.doesNotMatch(y, /platform: ld2451|^ld2451:|uart_hlk_ld2451/m, "consommateurs retirés");
  assert.ok(radar51.includes("id: ld2451_detection"), "radar51 en v3 (réglages HA)");
  assert.doesNotMatch(y, /radar_hlk_ld2451|ld2451_detection|ld2451_max_distance|Réappliquer le profil/, "réglages template du hub retirés aussi");
  assert.match(y, /x->set_baud_rate\(BAUDS\[step\]\);\n\s+x->load_settings\(false\);/);
  assert.match(y, /l\[0\] == 0xF4 && l\[1\] == 0xF3 && l\[2\] == 0xF2 && l\[3\] == 0xF1/);
  assert.match(y, /name: "Diag UART"/);
  // Carte : debug, uptime, cause du redémarrage ; wifi / api / ota intacts.
  for (const k of ["^debug:", "platform: debug", "reset_reason:", "platform: uptime", "name: \"Diag activité GPIO\""]) assert.match(y, new RegExp(k, "m"), k);
  for (const block of ["api:\n  encryption:\n    key: !secret api_encryption_key", "ota:\n  - platform: esphome\n    password: !secret ota_password", "wifi:\n  ssid: !secret wifi_ssid"]) assert.ok(y.includes(block), block);
  assert.deepEqual(modelLib.parseEsphomeYaml(y).errors, []);
});

await test("Diagnostic : broches libres sûres seulement (moteur de broches), lecture sans pull + transitions", () => {
  const plan = diag.generateDiagnosticYaml(radar51);
  const chip = engine.CHIPS.ESP32;
  for (const g of plan.gpios) {
    assert.ok(!chip.flash.includes(g) && !chip.strapping.includes(g) && !chip.inputOnly.includes(g) && !chip.uart0.includes(g), `GPIO${g}`);
    assert.ok(g !== 16 && g !== 17);
  }
  assert.deepEqual(plan.gpios, [4, 13, 14, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33]);
  assert.match(plan.yaml, /- platform: gpio\n    name: "Diag GPIO4"\n    id: diag_gpio_4\n    entity_category: diagnostic\n    pin:\n      number: GPIO4\n      mode:\n        input: true\n    use_interrupt: false\n    on_state:\n      - lambda: id\(diag_edges\)\[0\]\+\+;/);
  assert.doesNotMatch(plan.yaml, /pullup|pulldown/);
  assert.equal(diag.generateDiagnosticYaml(radar51, { freePins: false }).gpios.length, 0);
});

await test("Diagnostic catalogue : I²C scan, 1-Wire listé, UART conservé avec debug + compteurs, Ethernet respecté", () => {
  const a8 = diag.generateDiagnosticYaml(catalogYaml["KinCony-KC868-A8"]);
  assert.match(a8.yaml, /^i2c:[\s\S]*?scan: true/m);
  assert.equal(a8.oneWire.length, 1);
  assert.match(a8.yaml, /Diag 1-Wire/);
  assert.match(a8.yaml, /->get_devices\(\)/);
  for (const g of [0, 17, 19, 21, 22, 25, 26, 27]) assert.ok(!a8.gpios.includes(g), `GPIO${g} (Ethernet RMII)`);
  assert.doesNotMatch(a8.yaml, /Diag signal Wi-Fi/, "pas de wifi_signal sur une carte Ethernet");
  // UART piloté par requêtes (switch uart) avec son propre debug : conservé tel quel, pas d'écoute seule.
  const aio = diag.generateDiagnosticYaml(catalogYaml["KinCony-AIO"]);
  assert.equal(aio.uart, null);
  assert.match(aio.yaml, /UARTDebug::log_string\(direction, bytes\);/);
  assert.doesNotMatch(aio.yaml, /diag_bytes_0/);
  assert.ok(aio.notes.some((n) => /requête/.test(n)));
  // UART sans débogage : debug BOTH + compteurs d'octets reçus / envoyés.
  const multi = diag.generateDiagnosticYaml(catalogYaml["ESP32-Multiboard"]);
  assert.match(multi.yaml, /debug:\n\s+direction: BOTH[\s\S]*?UARTDebug::log_hex\(direction, bytes, ' '\);\n\s+id\(diag_bytes_0\)\[direction == uart::UART_DIRECTION_RX \? 0 : 1\] \+= bytes\.size\(\);/);
  assert.match(multi.yaml, /name: "Diag UART uart_bus octets reçus"/);
  assert.match(multi.yaml, /^i2c:[\s\S]*?scan: true/m);
  for (const slug of CATALOG) assert.deepEqual(modelLib.parseEsphomeYaml(diag.generateDiagnosticYaml(catalogYaml[slug]).yaml).errors, [], slug);
});

await test("Corrections : inverser RX/TX, débit, adresse I²C (nouvelle version du YAML normal)", () => {
  const swapped = diag.swapUartPins(radar51, "uart_hlk_ld2451");
  assert.match(swapped, /rx_pin: GPIO16\n    tx_pin: GPIO17\n    baud_rate: 115200/);
  assert.equal(diag.swapUartPins(swapped, null), radar51);
  assert.match(diag.setUartSettings(radar51, "uart_hlk_ld2451", { baud: 256000 }), /baud_rate: 256000/);
  assert.match(diag.setUartSettings(radar51, null, { rx: 16, tx: 17, baud: 9600 }), /rx_pin: GPIO16\n    tx_pin: GPIO17\n    baud_rate: 9600/);
  const bme = "esphome:\n  name: t\nesp32:\n  board: esp32dev\ni2c:\n  sda: GPIO21\n  scl: GPIO22\nsensor:\n  - platform: bme280_i2c\n    address: 0x76\n    temperature:\n      name: T\n  - platform: bh1750\n    name: Lux\n";
  const m = modelLib.parseEsphomeYaml(bme);
  const c = m.components.find((x) => x.platform === "bme280_i2c");
  assert.match(diag.setI2cAddress(bme, c, "0x77"), /platform: bme280_i2c\n    address: 0x77\n/);
  const bh = m.components.find((x) => x.platform === "bh1750");
  assert.match(diag.setI2cAddress(bme, bh, "0x5C"), /name: Lux\n    address: 0x5C/);
});

// ─── Règles de la checklist ───────────────────────────────────────────────────────────────────
const model51 = modelLib.parseEsphomeYaml(radar51);
let key = 1;
function snap({ entities = [], logs = [], status = "prêt", liveForMs = 20000 } = {}) {
  const ents = [];
  const values = {};
  const history = {};
  for (const e of entities) {
    const k = key++;
    ents.push({ key: k, domain: e.domain || "sensor", objectId: e.objectId || "", name: e.name, unit: e.unit || "" });
    if (e.value !== undefined) values[k] = { value: e.value, at: Date.now() };
    if (e.history) history[k] = e.history;
  }
  return { status, liveForMs, entities: ents, values, history, logs: logs.map((message) => ({ at: Date.now(), level: "INFO", message })) };
}
const step = (sections, kind, id) => sections.find((s) => s.kind === kind)?.steps.find((s) => s.id === id);
const t0 = Date.now() - 30000;

await test("Checklist UART : aucun octet → échec + « Inverser rx_pin et tx_pin »", () => {
  const s = rules.buildChecklist(model51, snap({ entities: [{ name: "LD2451 octets reçus", value: 0, history: [[t0, 0], [t0 + 20000, 0]] }, { name: "LD2451 trames valides", value: 0 }, { name: "LD2451 trames invalides", value: 0 }] }));
  const b = step(s, "uart", "bytes");
  assert.equal(b.state, "fail");
  assert.match(b.action, /Inverser rx_pin et tx_pin/);
  assert.deepEqual({ rx: b.fix.rx, tx: b.fix.tx }, { rx: 16, tx: 17 });
  // Avant 12 s : on attend, sans conclure.
  const early = rules.buildChecklist(model51, snap({ liveForMs: 3000, entities: [{ name: "LD2451 octets reçus", value: 0 }] }));
  assert.equal(step(early, "uart", "bytes").state, "wait");
});

await test("Checklist UART : octets sans trame → « Essayer 256000 bauds » ; tout va bien → OK", () => {
  const s = rules.buildChecklist(model51, snap({ entities: [{ name: "LD2451 octets reçus", value: 900, history: [[t0, 100], [t0 + 20000, 900]] }, { name: "LD2451 trames valides", value: 0 }, { name: "LD2451 trames invalides", value: 40 }] }));
  const f = step(s, "uart", "frames");
  assert.equal(f.state, "fail");
  assert.equal(f.action, "Essayer 256000 bauds");
  assert.equal(f.fix.baud, 256000);
  assert.equal(step(s, "uart", "bad").state, "fail");
  const ok = rules.buildChecklist(model51, snap({ entities: [{ name: "LD2451 octets reçus", value: 900, history: [[t0, 100], [t0 + 20000, 900]] }, { name: "LD2451 trames valides", value: 80 }, { name: "LD2451 trames invalides", value: 1 }, { domain: "text_sensor", name: "LD2451 réglage radar", value: "OK : 100 m, 2 sens, 0 km/h" }] }));
  for (const id of ["bytes", "frames", "bad", "dir", "baud", "profile"]) assert.equal(step(ok, "uart", id).state, "ok", id);
});

await test("Checklist UART : résumé des logs ld2451 (YAML sans capteurs de diagnostic)", () => {
  const s = rules.buildChecklist(model51, snap({ logs: ["[I][ld2451:210]: ld2451: 0 octets (+0 en 10 s), ok=0, bad=0, cibles=0"] }));
  assert.equal(step(s, "uart", "bytes").state, "fail");
  const none = rules.buildChecklist(model51, snap({}));
  assert.equal(step(none, "uart", "bytes").fix.kind, "diagnostic");
});

await test("Checklist UART en diagnostic : activité sur le TX → « inverser ? », auto-détection → réglage proposé", () => {
  const text = "17@115200=0/0;17@9600=0/0;17@256000=0/0;r17=0;16@115200=1250/87;16@9600=600/0;16@256000=300/0;r16=40;test=9600";
  const d = rules.parseDiagUart(text);
  assert.equal(d.combos.length, 6);
  assert.deepEqual(d.recent, { 17: 0, 16: 40 });
  assert.equal(d.testing, 9600);
  assert.deepEqual(rules.bestUartSetting(d, [17, 16]), { rx: 16, tx: 17, baud: 115200, frames: 87, bytes: 1250 });
  const s = rules.buildChecklist(model51, snap({ entities: [{ domain: "text_sensor", name: "Diag UART", value: text }] }), { diagUartBus: "uart_hlk_ld2451" });
  const dir = step(s, "uart", "dir");
  assert.equal(dir.state, "fail");
  assert.equal(dir.detail, "Activité détectée sur GPIO16 alors que le RX est configuré sur GPIO17 : inverser ?");
  const auto = step(s, "uart", "auto");
  assert.equal(auto.state, "fail");
  assert.deepEqual({ rx: auto.fix.rx, tx: auto.fix.tx, baud: auto.fix.baud }, { rx: 16, tx: 17, baud: 115200 });
  assert.deepEqual(rules.parseGpioActivity("4:0 13:2 33:15"), { 4: 0, 13: 2, 33: 15 });
});

const bmeYaml = "esphome:\n  name: t\nesp32:\n  board: esp32dev\nwifi:\n  ssid: x\ni2c:\n  sda: GPIO21\n  scl: GPIO22\none_wire:\n  - platform: gpio\n    pin: GPIO4\nsensor:\n  - platform: bme280_i2c\n    address: 0x76\n    temperature:\n      name: Température\n  - platform: dallas_temp\n    name: Sonde eau\n  - platform: adc\n    pin: GPIO34\n    name: Batterie\nbinary_sensor:\n  - platform: gpio\n    pin: GPIO13\n    name: Bouton\n";
const bmeModel = modelLib.parseEsphomeYaml(bmeYaml);

await test("Checklist I²C : « adresse 0x77 trouvée au lieu de 0x76 » + correction ; bus vide → SDA/SCL", () => {
  const s = rules.buildChecklist(bmeModel, snap({ logs: ["[C][i2c.idf:119]: Found device at address 0x77"] }));
  assert.equal(step(s, "i2c", "scan").state, "ok");
  const addr = s.find((x) => x.kind === "i2c").steps.find((x) => x.id.startsWith("addr-"));
  assert.equal(addr.state, "fail");
  assert.equal(addr.detail, "Adresse 0x77 trouvée au lieu de 0x76.");
  assert.equal(addr.fix.address, "0x77");
  assert.match(diag.setI2cAddress(bmeYaml, addr.fix.component, addr.fix.address), /address: 0x77/);
  const empty = rules.buildChecklist(bmeModel, snap({ logs: ["[C][i2c.idf:115]: Found no devices"] }));
  assert.equal(step(empty, "i2c", "scan").state, "fail");
  assert.match(step(empty, "i2c", "scan").action, /SDA \(GPIO21\) et SCL \(GPIO22\) inversés/);
  const unknown = rules.buildChecklist(bmeModel, snap({}));
  assert.equal(step(unknown, "i2c", "scan").fix.kind, "diagnostic");
});

await test("Checklist 1-Wire : aucune sonde → pull-up 4,7 kΩ ; sonde listée → OK", () => {
  const none = rules.buildChecklist(bmeModel, snap({ logs: ["[W][gpio.one_wire:086]:   Found no devices!"] }));
  assert.equal(step(none, "one_wire", "probes").state, "fail");
  assert.match(step(none, "one_wire", "probes").action, /4,7 kΩ/);
  const one = rules.buildChecklist(bmeModel, snap({ entities: [{ domain: "text_sensor", name: "Diag 1-Wire diag_ow_0", value: "28FF641E8216C3A1" }, { name: "Sonde eau", value: 85 }] }));
  assert.equal(step(one, "one_wire", "probes").state, "ok");
  assert.equal(step(one, "one_wire", "pullup").state, "ok");
  assert.equal(one.find((x) => x.kind === "one_wire").steps.find((x) => x.title === "Sonde eau").state, "warn", "85 °C = lecture ratée");
});

await test("Checklist GPIO / analogique et alimentation (RSSI, uptime, brownout)", () => {
  const s = rules.buildChecklist(bmeModel, snap({ entities: [
    { domain: "binary_sensor", name: "Bouton", value: true },
    { name: "Batterie", value: 3.3, unit: "V" },
    { name: "Signal Wi-Fi", objectId: "signal_wi_fi", value: -88, unit: "dBm" },
    { name: "Diag uptime", value: 40, history: [[t0, 900], [t0 + 10000, 910], [t0 + 20000, 40]] },
    { domain: "text_sensor", name: "Diag cause du redémarrage", value: "Brownout reset" },
  ] }));
  const gpio = s.find((x) => x.kind === "gpio");
  assert.equal(gpio.steps.find((x) => x.title.startsWith("Bouton")).detail, "État en direct : Actif.");
  assert.equal(gpio.steps.find((x) => x.title.startsWith("Batterie")).state, "warn", "ADC saturé");
  assert.equal(step(s, "power", "rssi").state, "fail");
  assert.equal(step(s, "power", "uptime").state, "warn");
  assert.equal(step(s, "power", "reset").state, "fail");
  assert.equal(step(s, "power", "api").state, "ok");
  const off = rules.buildChecklist(bmeModel, snap({ status: "déconnecté" }));
  assert.equal(step(off, "power", "api").state, "fail");
  assert.equal(rules.sectionState(off[0]), "fail");
});

const esphomeBin = process.env.ESPHOME_BIN;
if (esphomeBin) {
  await test("esphome config valide les YAML de diagnostic (radar51 + 3 appareils du catalogue)", () => {
    const dir = mkdtempSync(join(tmpdir(), "dfesp-diag-"));
    const components = fileURLToPath(new URL("../components", import.meta.url));
    const cases = { radar51, ...catalogYaml };
    for (const [name, base] of Object.entries(cases)) {
      const y = yamlLib.resolveDevforgeComponents(diag.generateDiagnosticYaml(base).yaml, components);
      const secrets = [...new Set([...y.matchAll(/!secret\s+(\w+)/g)].map((m) => m[1]))];
      writeFileSync(join(dir, "secrets.yaml"), secrets.map((s) => (s === "api_encryption_key" ? `${s}: "${Buffer.alloc(32, 1).toString("base64")}"` : `${s}: "secret-value"`)).join("\n") + "\n");
      const file = join(dir, `${name}.yaml`);
      writeFileSync(file, y);
      try {
        execFileSync(esphomeBin, ["config", file], { stdio: "pipe" });
      } catch (err) {
        throw new Error(`${name} : ${String(err.stdout || "").split("\n").filter((l) => /source|Invalid|requires|reserved|multiple/.test(l)).slice(0, 4).join(" | ")}`);
      }
    }
  });
}


await test("Firmware normal LD2450 : pas d'auto-détection, radar muet → flux corrompu ; watchdog expliqué", () => {
  const y = "esphome:\n  name: r\nesp32:\n  board: esp32dev\nuart:\n  - id: u\n    rx_pin: GPIO16\n    tx_pin: GPIO17\n    baud_rate: 256000\nld2450:\n  - id: radar\n    uart_id: u\nsensor:\n  - platform: ld2450\n    ld2450_id: radar\n    target_count:\n      name: \"Cibles LD2450\"\n";
  const model = modelLib.parseEsphomeYaml(y);
  const ent = (key, domain, name) => ({ key, domain, objectId: name.toLowerCase().replace(/ /g, "_"), name, unit: "", deviceClass: "", category: "" });
  const entities = [ent(1, "sensor", "Cibles LD2450"), ent(2, "binary_sensor", "Présence LD2450"), ent(3, "text_sensor", "Cause du redémarrage")];
  const logs = [
    { at: 0, level: "C", message: "[C][ld2450:191]: LD2450:\n  Firmware version: 0.00.00000000" },
    { at: 1, level: "W", message: "[W][ld2450:774]: Max command length exceeded; ignoring" },
    { at: 2, level: "W", message: "[W][component:453]: interval took a long time for an operation (2310 ms)" },
    { at: 3, level: "D", message: "[D][http_request.idf:044]: Received response header" },
  ];
  const silent = { status: "prêt", liveForMs: 60000, entities, values: { 1: { value: null, at: 0 }, 2: { value: null, at: 0 }, 3: { value: "Task watchdog", at: 0 } }, logs };
  const sections = rules.buildChecklist(model, silent);
  const uart = sections.find((s) => s.kind === "uart" || /uart/i.test(s.title));
  assert.ok(uart, "bloc UART");
  assert.ok(!uart.steps.some((st) => st.id === "auto"), "pas d'auto-détection en firmware normal");
  const radar = uart.steps.find((st) => st.id === "radar");
  assert.equal(radar.state, "fail");
  assert.match(radar.detail, /aucune trame valide/);
  assert.match(radar.detail, /version 0\.00/);
  const swapStep = uart.steps.find((st) => st.id === "swap");
  assert.ok(swapStep, "flux corrompu → RX/TX inversés suspectés");
  assert.equal(swapStep.fix.kind, "uart");
  assert.equal(swapStep.fix.label, "Inverser RX/TX");
  assert.deepEqual([swapStep.fix.rx, swapStep.fix.tx], [17, 16], "un clic : rx ↔ tx dans le YAML");
  const reset = sections.flatMap((s) => s.steps).find((st) => st.id === "reset");
  if (!reset) console.log(JSON.stringify(sections.map((s) => [s.id, s.steps.map((x) => x.id)])));
  assert.match(reset.detail, /Task watchdog — dernière ligne suspecte.*http_request/);
  assert.match(reset.action, /YAML v4/);
  const ok = rules.buildChecklist(model, { ...silent, values: { 1: { value: 2, at: 0 }, 2: { value: true, at: 0 } } });
  const r2 = ok.find((s) => s.steps.some((st) => st.id === "radar")).steps.find((st) => st.id === "radar");
  assert.equal(r2.state, "ok");
  assert.match(r2.detail, /cibles : 2/);
  assert.ok(!ok.flatMap((s) => s.steps).some((st) => st.id === "swap"), "radar qui publie : pas de suggestion d'inversion");
});

console.log(`\n${passed} test(s) réussi(s), ${failed} en échec.`);
if (failed) process.exitCode = 1;

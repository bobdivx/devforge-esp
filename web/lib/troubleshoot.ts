/**
 * Règles de l'assistant « Dépannage » : une checklist par composant, adaptée à son bus, calculée
 * à partir du modèle YAML (esphome-model) et de l'état en direct de l'API native (flux SSE).
 * Fonctions pures : testées sans navigateur (scripts/test-troubleshoot.mjs).
 */
import type { Bus, EsphomeModel, ModelComponent } from "./esphome-model";
import { EXPECTED_BAUD, UART_TEST_BAUDS } from "./diagnostic-yaml";
import { t } from "../i18n";

export type StepState = "ok" | "warn" | "fail" | "wait";

export type Fix =
  | { kind: "uart"; label: string; busId: string | null; rx?: number; tx?: number; baud?: number }
  | { kind: "i2c_address"; label: string; component: Pick<ModelComponent, "domain" | "platform" | "index">; address: string }
  | { kind: "diagnostic"; label: string };

export interface Step {
  id: string;
  title: string;
  state: StepState;
  /** Constat en langage simple. */
  detail: string;
  /** Action proposée (texte), éventuellement réalisable en un clic (`fix`). */
  action?: string;
  fix?: Fix;
}

export interface Section {
  id: string;
  kind: "uart" | "i2c" | "one_wire" | "gpio" | "power";
  title: string;
  subtitle: string;
  steps: Step[];
}

export interface LiveEntity {
  key: number;
  domain: string;
  objectId: string;
  name: string;
  unit?: string;
}

export interface LiveSnapshot {
  status: string;
  /** Temps écoulé depuis que le flux est « prêt » (ms) : on laisse 12 s avant de conclure. */
  liveForMs: number;
  entities: LiveEntity[];
  values: Record<number, { value: unknown; at: number }>;
  history?: Record<number, [number, number][]>;
  logs: { at: number; level: string; message: string }[];
  now?: number;
}

export const SETTLE_MS = 12000;

// ─── Lecture de l'état en direct ────────────────────────────────────────────────────────────────

function norm(s: string) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function findEntity(snap: LiveSnapshot, test: RegExp | ((e: LiveEntity) => boolean), domain?: string): LiveEntity | undefined {
  return snap.entities.find((e) => (!domain || e.domain === domain) && (typeof test === "function" ? test(e) : test.test(norm(e.name)) || test.test(e.objectId)));
}

export function valueOf(snap: LiveSnapshot, e: LiveEntity | undefined): unknown {
  return e ? snap.values[e.key]?.value : undefined;
}

function numberOf(snap: LiveSnapshot, e: LiveEntity | undefined): number | null {
  const v = valueOf(snap, e);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Hausse d'un compteur sur la fenêtre récente (historique du flux), null si inconnu. */
function recentDelta(snap: LiveSnapshot, e: LiveEntity | undefined, windowMs = 15000): number | null {
  if (!e) return null;
  const h = snap.history?.[e.key];
  const now = snap.now ?? Date.now();
  if (h && h.length >= 2) {
    const last = h[h.length - 1];
    const ref = [...h].reverse().find(([t]) => last[0] - t >= windowMs) ?? h[0];
    return last[1] - ref[1];
  }
  const v = numberOf(snap, e);
  if (v == null) return null;
  return snap.values[e.key] && now - snap.values[e.key].at < windowMs ? null : 0;
}

/** Dernier résumé périodique du composant LD2451 (« ld2451: N octets (+D en 10 s), ok=, bad= »). */
export function ld2451Summary(logs: LiveSnapshot["logs"]) {
  for (let i = logs.length - 1; i >= 0; i--) {
    const m = logs[i].message.match(/ld2451: (\d+) octets \(\+(\d+) en 10 s\), ok=(\d+), bad=(\d+)/);
    if (m) return { bytes: Number(m[1]), recent: Number(m[2]), ok: Number(m[3]), bad: Number(m[4]) };
  }
  return null;
}

/** Adresses I²C listées par le scan (logs rejoués à la connexion) ; null si aucun scan vu. */
export function i2cScan(logs: LiveSnapshot["logs"]): string[] | null {
  let seen = false;
  const found = new Set<string>();
  for (const l of logs) {
    if (!/i2c/i.test(l.message)) continue;
    if (/Found no (?:I2C )?devices/i.test(l.message)) seen = true;
    const m = l.message.match(/Found (?:i2c |I2C )?device at address (0x[0-9A-Fa-f]{2})/);
    if (m) {
      seen = true;
      found.add(`0x${m[1].slice(2).toUpperCase()}`);
    }
  }
  return seen ? [...found] : null;
}

/** Sondes 1-Wire listées (logs du bus ou text_sensor « Diag 1-Wire ») ; null si inconnu. */
export function oneWireFound(snap: LiveSnapshot): string[] | null {
  const diag = snap.entities.filter((e) => e.domain === "text_sensor" && /^diag 1-wire/i.test(e.name));
  if (diag.length) {
    const out: string[] = [];
    let known = false;
    for (const e of diag) {
      const v = valueOf(snap, e);
      if (typeof v !== "string") continue;
      known = true;
      out.push(...(v.match(/[0-9A-F]{16}/gi) || []).map((a) => `0x${a.toUpperCase()}`));
    }
    if (known) return out;
  }
  let seen = false;
  const out = new Set<string>();
  for (const l of snap.logs) {
    if (/one_wire|dallas/i.test(l.message) && /Found no devices/i.test(l.message)) seen = true;
    if (/one_wire|dallas/i.test(l.message) && /Found devices:/i.test(l.message)) seen = true;
    const m = l.message.match(/\b0x([0-9a-f]{16})\b \(/i);
    if (m) {
      seen = true;
      out.add(`0x${m[1].toUpperCase()}`);
    }
  }
  return seen ? [...out] : null;
}

export interface UartCombo {
  rx: number;
  baud: number;
  bytes: number;
  frames: number;
}

export interface DiagUart {
  combos: UartCombo[];
  /** Octets reçus sur chaque broche pendant les 2 dernières secondes. */
  recent: Record<number, number>;
  testing: number | null;
}

/** Décode le text_sensor « Diag UART » : « 16@115200=1250/87;…;r16=40;r17=0;test=115200 ». */
export function parseDiagUart(text: unknown): DiagUart | null {
  if (typeof text !== "string" || !text.includes("@")) return null;
  const combos: UartCombo[] = [];
  const recent: Record<number, number> = {};
  let testing: number | null = null;
  for (const part of text.split(";")) {
    let m = part.match(/^(\d+)@(\d+)=(\d+)\/(\d+)$/);
    if (m) {
      combos.push({ rx: Number(m[1]), baud: Number(m[2]), bytes: Number(m[3]), frames: Number(m[4]) });
      continue;
    }
    m = part.match(/^r(\d+)=(\d+)$/);
    if (m) recent[Number(m[1])] = Number(m[2]);
    m = part.match(/^test=(\d+)$/);
    if (m) testing = Number(m[1]);
  }
  return combos.length ? { combos, recent, testing } : null;
}

/** Décode « Diag activité GPIO » : « 4:0 13:2 … » (transitions sur 2 s). */
export function parseGpioActivity(text: unknown): Record<number, number> {
  const out: Record<number, number> = {};
  if (typeof text !== "string") return out;
  for (const m of text.matchAll(/(\d+):(\d+)/g)) out[Number(m[1])] = Number(m[2]);
  return out;
}

/** Meilleur réglage UART d'après l'auto-détection : le plus de trames, sinon rien de concluant. */
export function bestUartSetting(diag: DiagUart | null, pins: [number, number]): { rx: number; tx: number; baud: number; frames: number; bytes: number } | null {
  if (!diag) return null;
  const best = [...diag.combos].sort((a, b) => b.frames - a.frames || b.bytes - a.bytes)[0];
  if (!best || best.frames < 2) return null;
  return { rx: best.rx, tx: best.rx === pins[0] ? pins[1] : pins[0], baud: best.baud, frames: best.frames, bytes: best.bytes };
}

// ─── Sections ───────────────────────────────────────────────────────────────────────────────────

/** Radars à trame de taille fixe (en-tête AA FF 03 00 … 55 CC) : contrôle de qualité du flux. */
const FIXED_FRAME_BYTES: Record<string, number> = { ld2450: 30 };

const DEFAULT_I2C: Record<string, string> = {
  bme280_i2c: "0x77",
  bme280: "0x77",
  bmp280_i2c: "0x77",
  bmp280: "0x77",
  bme680: "0x76",
  aht10: "0x38",
  ahtxx: "0x38",
  sht3xd: "0x44",
  sht4x: "0x44",
  bh1750: "0x23",
  scd4x: "0x62",
  scd30: "0x61",
  ssd1306_i2c: "0x3C",
  sh1106_i2c: "0x3C",
  ads1115: "0x48",
  pcf8574: "0x20",
  mcp23017: "0x20",
  ina219: "0x40",
  ina226: "0x40",
  vl53l0x: "0x29",
  tsl2561: "0x39",
  htu21d: "0x40",
  sgp30: "0x58",
  ccs811: "0x5A",
  mpu6050: "0x68",
  ds1307: "0x68",
};

function label(c: ModelComponent) {
  return c.name || c.id || c.platform;
}

function hex2(a: string) {
  const n = Number(a);
  return Number.isFinite(n) ? `0x${n.toString(16).toUpperCase().padStart(2, "0")}` : a.toUpperCase().replace("0X", "0x");
}

function uartSection(model: EsphomeModel, bus: Bus, snap: LiveSnapshot, diag: DiagUart | null): Section {
  const single = model.buses.filter((b) => b.kind === "uart").length === 1;
  const consumers = model.components.filter((c) => c.bus?.kind === "uart" && (c.bus.id === bus.id || (!c.bus.id && single)));
  const platform = consumers.find((c) => c.domain === "component")?.platform || consumers[0]?.platform || "";
  const rx = bus.rx?.gpio ?? null;
  const tx = bus.tx?.gpio ?? null;
  const baud = bus.baud ?? null;
  const settled = snap.liveForMs >= SETTLE_MS;
  const steps: Step[] = [];
  const swap: Fix | undefined = rx != null && tx != null ? { kind: "uart", label: t("troubleshoot.swap_rx_pin_tx_pin_2"), busId: bus.id, rx: tx, tx: rx } : undefined;
  const altBaud = (b: number | null) => (EXPECTED_BAUD[platform] && EXPECTED_BAUD[platform] !== b ? EXPECTED_BAUD[platform] : UART_TEST_BAUDS.find((x) => x !== b && x !== 9600) ?? 256000);

  // Compteurs : capteurs de diagnostic du composant, sinon son résumé dans les logs.
  // Compteur propre à ce bus (« Diag UART <id> octets reçus ») d'abord, sinon générique si un seul UART.
  const busTag = (bus.id || "").toLowerCase();
  const eBytes =
    (busTag ? findEntity(snap, (e) => e.domain === "sensor" && /octets recus/.test(norm(e.name)) && norm(e.name).includes(busTag)) : undefined) ??
    (single ? findEntity(snap, /octets recus|bytes received|bytes_received/, "sensor") : undefined);
  const eOk = findEntity(snap, /trames valides|frames valid|frames_valid/, "sensor");
  const eBad = findEntity(snap, /trames invalides|frames invalid|frames_invalid/, "sensor");
  const summary = platform === "ld2451" ? ld2451Summary(snap.logs) : null;
  let bytes = numberOf(snap, eBytes);
  let ok = numberOf(snap, eOk);
  let bad = numberOf(snap, eBad);
  let recent = recentDelta(snap, eBytes);
  if (bytes == null && summary) {
    bytes = summary.bytes;
    ok = summary.ok;
    bad = summary.bad;
    recent = summary.recent;
  }

  if (diag && rx != null && tx != null) {
    // Mode diagnostic : réception seule sur les deux broches, débits en rotation.
    const onRx = diag.combos.filter((c) => c.rx === rx).reduce((n, c) => n + c.bytes, 0);
    const onTx = diag.combos.filter((c) => c.rx === tx).reduce((n, c) => n + c.bytes, 0);
    const best = bestUartSetting(diag, [rx, tx]);
    steps.push(
      onRx > 0
        ? { id: "dir", title: t("troubleshoot.tx_rx_direction"), state: "ok", detail: t("troubleshoot.module_does_transmit_gpio_esp", { rx, onRx }) }
        : onTx > 0
          ? { id: "dir", title: t("troubleshoot.tx_rx_direction"), state: "fail", detail: t("common.activity_detected_gpio_while_rx", { tx, rx }), action: t("troubleshoot.swap_rx_pin_tx_pin_2"), fix: swap }
          : { id: "dir", title: t("troubleshoot.tx_rx_direction"), state: settled ? "fail" : "wait", detail: settled ? t("troubleshoot.no_bytes_gpio_gpio", { rx, tx }) : t("troubleshoot.listening_both_pins"), action: settled ? t("troubleshoot.check_5_v_supply_common") : undefined },
    );
    const tested = new Set(diag.combos.filter((c) => c.bytes > 0 || c.frames > 0).map((c) => c.baud));
    steps.push(
      best
        ? best.rx === rx && best.baud === baud
          ? { id: "auto", title: t("troubleshoot.auto_detection"), state: "ok", detail: t("troubleshoot.current_setting_confirmed_rx_gpio", { rx, baud, frames: best.frames }) }
          : {
              id: "auto",
              title: t("troubleshoot.auto_detection"),
              state: "fail",
              detail: t("troubleshoot.valid_frames_rx_gpio_tx", { rx: best.rx, tx: best.tx, baud: best.baud, frames: best.frames }),
              action: t("troubleshoot.switch_rx_gpio_tx_gpio", { rx: best.rx, tx: best.tx, baud: best.baud }),
              fix: { kind: "uart", label: t("troubleshoot.apply_setting"), busId: bus.id, rx: best.rx, tx: best.tx, baud: best.baud },
            }
        : { id: "auto", title: t("troubleshoot.auto_detection"), state: tested.size >= 2 || settled ? "warn" : "wait", detail: t("troubleshoot.trying_baud_both_pins_no", { p0: diag.combos.map((c) => c.baud).filter((b, i, a) => a.indexOf(b) === i).join(", "), p1: diag.testing ? t("troubleshoot.now_testing", { testing: diag.testing }) : "" }) },
    );
    // Qualité du flux : trames de taille fixe (LD2450 : 30 octets) → trames attendues ≈ octets / 30.
    // Le bon débit avec très peu d'en-têtes valides = octets corrompus (alimentation, masse, fils).
    const frameSize = FIXED_FRAME_BYTES[platform];
    const atBaud = diag.combos.find((c) => c.rx === rx && c.baud === (baud ?? 0));
    if (frameSize && atBaud && atBaud.bytes >= frameSize * 50) {
      const expected = Math.round(atBaud.bytes / frameSize);
      const ratio = atBaud.frames / expected;
      steps.push(
        ratio >= 0.5
          ? { id: "quality", title: t("troubleshoot.stream_quality"), state: "ok", detail: t("troubleshoot.stream_quality_detail", { frames: atBaud.frames, expected, bytes: atBaud.bytes }) }
          : {
              id: "quality",
              title: t("troubleshoot.stream_quality"),
              state: ratio < 0.2 ? "fail" : "warn",
              detail: t("troubleshoot.stream_corrupted", { frames: atBaud.frames, expected, bytes: atBaud.bytes, baud: atBaud.baud }),
              action: t("troubleshoot.stream_corrupted_action"),
            },
      );
    }
  } else if (bytes == null && RADAR_UART.has(platform) && radarPublishSteps(platform, snap, settled, swap).length) {
    // Firmware normal : pas d'auto-détection ; on juge sur ce que le composant publie réellement.
    steps.push(...radarPublishSteps(platform, snap, settled, swap));
  } else if (bytes == null) {
    steps.push({
      id: "bytes",
      title: t("troubleshoot.bytes_received"),
      state: settled ? "warn" : "wait",
      detail: settled ? t("troubleshoot.component_doesn_t_publish_byte") : t("troubleshoot.reading_counters"),
      action: settled ? t("troubleshoot.start_diagnostic_mode_listen_both") : undefined,
      fix: settled ? { kind: "diagnostic", label: t("common.start_diagnostic_mode") } : undefined,
    });
  } else {
    const flowing = (recent ?? 0) > 0 || (recent == null && bytes > 0);
    steps.push(
      flowing
        ? { id: "bytes", title: t("troubleshoot.bytes_received"), state: "ok", detail: t("troubleshoot.bytes_received_2", { bytes, p1: recent != null ? t("troubleshoot.recently", { recent }) : "" }) }
        : {
            id: "bytes",
            title: t("troubleshoot.bytes_received"),
            state: settled ? "fail" : "wait",
            detail: settled ? t("troubleshoot.no_bytes_received_gpio", { p0: rx ?? "?", p1: bytes ? t("troubleshoot.while_total", { bytes }) : "" }) : t("troubleshoot.waiting_first_bytes"),
            action: settled ? t("troubleshoot.check_module_tx_esp_rx") : undefined,
            fix: settled ? swap : undefined,
          },
    );
    if (ok != null) {
      steps.push(
        ok > 0
          ? { id: "frames", title: t("troubleshoot.valid_frames"), state: "ok", detail: t("troubleshoot.frames_decoded", { ok }) }
          : bytes > 0
            ? { id: "frames", title: t("troubleshoot.valid_frames"), state: settled ? "fail" : "wait", detail: t("troubleshoot.bytes_are_coming_but_no"), action: t("troubleshoot.try_baud_2", { p0: altBaud(baud) }), fix: { kind: "uart", label: t("troubleshoot.switch_baud_2", { p0: altBaud(baud) }), busId: bus.id, baud: altBaud(baud) } }
            : { id: "frames", title: t("troubleshoot.valid_frames"), state: "wait", detail: t("troubleshoot.no_bytes_decode_yet") },
      );
    }
    if (ok != null && bad != null && ok + bad > 0) {
      const ratio = bad / (ok + bad);
      steps.push(
        ratio <= 0.05
          ? { id: "bad", title: t("troubleshoot.invalid_frames"), state: "ok", detail: t("troubleshoot.invalid_out", { bad, p1: ok + bad, p2: Math.round(ratio * 100) }) }
          : { id: "bad", title: t("troubleshoot.invalid_frames"), state: ratio > 0.5 ? "fail" : "warn", detail: t("troubleshoot.invalid_out", { bad, p1: ok + bad, p2: Math.round(ratio * 100) }), action: t("troubleshoot.shorten_wires_connect_grounds_move") },
      );
    }
    steps.push(
      flowing
        ? { id: "dir", title: t("troubleshoot.tx_rx_direction"), state: "ok", detail: t("troubleshoot.module_tx_gpio_esp_rx", { rx }) }
        : { id: "dir", title: t("troubleshoot.tx_rx_direction"), state: settled ? "warn" : "wait", detail: t("troubleshoot.module_tx_must_go_gpio", { rx, tx }), action: settled ? t("troubleshoot.swap_rx_pin_tx_pin") : undefined, fix: settled ? swap : undefined },
    );
  }

  const expected = EXPECTED_BAUD[platform];
  steps.push(
    expected && baud !== expected
      ? { id: "baud", title: t("common.baud_rate"), state: "warn", detail: t("troubleshoot.baud_configured_usually_talks_at", { p0: baud ?? "?", platform, expected }), action: t("troubleshoot.try_baud", { expected }), fix: { kind: "uart", label: t("troubleshoot.switch_baud", { expected }), busId: bus.id, baud: expected } }
      : { id: "baud", title: t("common.baud_rate"), state: "ok", detail: t("troubleshoot.baud", { p0: baud ?? "?", p1: expected ? t("troubleshoot.expected_value") : "" }) },
  );

  // Profil radar (LD2451) : réglage renvoyé par le composant.
  const cfg = findEntity(snap, /reglage radar|radar config|radar_config/, "text_sensor");
  const cfgText = valueOf(snap, cfg);
  if (typeof cfgText === "string" && cfgText) {
    const failed = /echec|échec|fail|sans reponse|sans réponse/i.test(cfgText);
    steps.push({ id: "profile", title: t("troubleshoot.radar_profile"), state: failed ? "fail" : "ok", detail: cfgText, action: failed ? t("troubleshoot.radar_doesn_t_acknowledge_check", { tx }) : undefined });
  }

  return {
    id: `uart-${bus.id ?? "0"}`,
    kind: "uart",
    title: `UART · ${consumers.find((c) => c.domain === "component")?.platform.toUpperCase() || label(consumers[0] ?? ({ platform: t("common.peripheral") } as ModelComponent))}`,
    subtitle: t("troubleshoot.rx_gpio_tx_gpio_baud", { p0: rx ?? "?", p1: tx ?? "?", p2: baud ?? "?" }),
    steps,
  };
}

function i2cSection(model: EsphomeModel, bus: Bus, snap: LiveSnapshot): Section {
  const single = model.buses.filter((b) => b.kind === "i2c").length === 1;
  const comps = model.components.filter((c) => c.bus?.kind === "i2c" && (c.bus.id === bus.id || (!c.bus.id && single)));
  const scan = i2cScan(snap.logs);
  const settled = snap.liveForMs >= SETTLE_MS;
  const steps: Step[] = [];
  if (scan == null) {
    steps.push({
      id: "scan",
      title: t("troubleshoot.bus_scan"),
      state: settled ? "warn" : "wait",
      detail: settled ? t("troubleshoot.no_scan_results_logs") : t("troubleshoot.reading_boot_logs"),
      action: settled ? t("troubleshoot.start_diagnostic_mode_scan_true") : undefined,
      fix: settled ? { kind: "diagnostic", label: t("common.start_diagnostic_mode") } : undefined,
    });
  } else if (!scan.length) {
    steps.push({ id: "scan", title: t("troubleshoot.bus_scan"), state: "fail", detail: t("troubleshoot.no_device_answers_bus"), action: t("troubleshoot.sda_gpio_scl_gpio_swapped", { p0: bus.sda?.gpio ?? "?", p1: bus.scl?.gpio ?? "?" }) });
  } else {
    steps.push({ id: "scan", title: t("troubleshoot.bus_scan"), state: "ok", detail: t("troubleshoot.address_es_found", { p0: scan.join(", ") }) });
  }
  for (const c of comps) {
    const expected = hex2(c.address || DEFAULT_I2C[c.platform] || "");
    const name = label(c);
    if (scan && expected && /^0x/.test(expected)) {
      if (scan.includes(expected)) steps.push({ id: `addr-${c.domain}-${c.index}`, title: t("troubleshoot.address", { name }), state: "ok", detail: t("troubleshoot.present_bus", { expected }) });
      else {
        const other = scan.find((a) => !comps.some((x) => hex2(x.address || DEFAULT_I2C[x.platform] || "") === a));
        steps.push(
          other
            ? { id: `addr-${c.domain}-${c.index}`, title: t("troubleshoot.address", { name }), state: "fail", detail: t("troubleshoot.address_found_instead", { other, expected }), action: t("troubleshoot.use_address", { other }), fix: { kind: "i2c_address", label: t("troubleshoot.switch", { other }), component: { domain: c.domain, platform: c.platform, index: c.index }, address: other } }
            : { id: `addr-${c.domain}-${c.index}`, title: t("troubleshoot.address", { name }), state: "fail", detail: t("troubleshoot.missing_from_bus", { expected }), action: t("troubleshoot.check_module_wiring_power") },
        );
      }
    }
    const e = c.name ? findEntity(snap, (x) => x.name === c.name) : undefined;
    if (e) {
      const v = valueOf(snap, e);
      steps.push(
        typeof v === "number" && Number.isFinite(v)
          ? { id: `val-${c.domain}-${c.index}`, title: t("troubleshoot.reading", { name }), state: "ok", detail: `${Math.round(v * 100) / 100}${e.unit ? ` ${e.unit}` : ""}.` }
          : { id: `val-${c.domain}-${c.index}`, title: t("troubleshoot.reading", { name }), state: settled ? "warn" : "wait", detail: settled ? t("troubleshoot.no_valid_value") : t("troubleshoot.waiting_reading") },
      );
    }
  }
  return { id: `i2c-${bus.id ?? "0"}`, kind: "i2c", title: `I²C · ${comps.map(label).join(", ") || "bus"}`, subtitle: `SDA GPIO${bus.sda?.gpio ?? "?"} · SCL GPIO${bus.scl?.gpio ?? "?"}`, steps };
}

function oneWireSection(model: EsphomeModel, bus: Bus, snap: LiveSnapshot): Section {
  const single = model.buses.filter((b) => b.kind === "one_wire").length === 1;
  const comps = model.components.filter((c) => c.bus?.kind === "one_wire" && (c.bus.id === bus.id || (!c.bus.id && single)));
  const found = oneWireFound(snap);
  const settled = snap.liveForMs >= SETTLE_MS;
  const steps: Step[] = [];
  const pin = bus.pin?.gpio ?? bus.pins[0]?.gpio ?? null;
  if (found == null) {
    steps.push({ id: "probes", title: t("troubleshoot.probes_detected"), state: settled ? "warn" : "wait", detail: settled ? t("troubleshoot.probe_list_unknown") : t("common.loading_2"), action: settled ? t("troubleshoot.start_diagnostic_mode_list_bus") : undefined, fix: settled ? { kind: "diagnostic", label: t("common.start_diagnostic_mode") } : undefined });
  } else if (!found.length) {
    steps.push({ id: "probes", title: t("troubleshoot.probes_detected"), state: "fail", detail: t("troubleshoot.no_probe_gpio", { p0: pin ?? "?" }), action: t("troubleshoot.add_4_7_k_pull") });
  } else {
    steps.push({ id: "probes", title: t("troubleshoot.probes_detected"), state: found.length >= comps.length ? "ok" : "warn", detail: t("troubleshoot.text", { length: found.length, p1: found.join(", "), p2: comps.length > found.length ? t("troubleshoot.expected", { length: comps.length }) : "" }), action: comps.length > found.length ? t("troubleshoot.probe_missing_check_its_soldering") : undefined });
  }
  steps.push({ id: "pullup", title: t("troubleshoot.data_pull_up"), state: found?.length ? "ok" : "warn", detail: found?.length ? t("troubleshoot.bus_answers_pull_up_place") : t("troubleshoot.1_wire_needs_4_7") });
  for (const c of comps) {
    const e = c.name ? findEntity(snap, (x) => x.name === c.name) : undefined;
    const v = valueOf(snap, e);
    if (!e) continue;
    steps.push(
      typeof v === "number" && v !== 85 && v !== -127 && Number.isFinite(v)
        ? { id: `val-${c.index}`, title: label(c), state: "ok", detail: `${Math.round(v * 10) / 10}${e.unit ? ` ${e.unit}` : ""}.` }
        : { id: `val-${c.index}`, title: label(c), state: settled ? "warn" : "wait", detail: v === 85 || v === -127 ? t("troubleshoot.value_failed_reading_power_pull", { v }) : t("troubleshoot.no_reading_yet") },
    );
  }
  return { id: `ow-${bus.id ?? "0"}`, kind: "one_wire", title: `1-Wire · ${comps.map(label).join(", ") || "bus"}`, subtitle: `DATA GPIO${pin ?? "?"}`, steps };
}

function gpioSection(model: EsphomeModel, snap: LiveSnapshot): Section | null {
  const comps = model.components.filter((c) => !c.bus && c.pins.some((p) => p.gpio != null) && ["binary_sensor", "switch", "light", "output", "sensor", "fan"].includes(c.domain));
  if (!comps.length) return null;
  const settled = snap.liveForMs >= SETTLE_MS;
  const steps: Step[] = comps.map((c) => {
    const gpio = c.pins.find((p) => p.gpio != null)?.gpio;
    const name = label(c);
    const kind = c.platform === "adc" ? t("troubleshoot.analog_input") : /ledc|pwm/.test(c.platform) ? "PWM" : c.domain === "binary_sensor" ? t("troubleshoot.input") : t("troubleshoot.output");
    const e = c.name ? findEntity(snap, (x) => x.name === c.name) : undefined;
    const v = valueOf(snap, e);
    const id = `gpio-${c.domain}-${c.index}`;
    const title = `${name} · ${kind} GPIO${gpio}`;
    if (!e) {
      return c.domain === "output"
        ? { id, title, state: "ok" as StepState, detail: t("troubleshoot.output_driven_by_light_fan") }
        : { id, title, state: (settled ? "warn" : "wait") as StepState, detail: settled ? t("troubleshoot.entity_missing_from_board_does") : t("common.loading_2") };
    }
    if (v == null) return { id, title, state: (settled ? "warn" : "wait") as StepState, detail: t("troubleshoot.no_value_yet") };
    if (c.platform === "adc" && typeof v === "number") {
      const sat = v >= 3.1 || v <= 0.02;
      return { id, title, state: (sat ? "warn" : "ok") as StepState, detail: `${Math.round(v * 1000) / 1000}${e.unit ? ` ${e.unit}` : ""}`, action: sat ? (v <= 0.02 ? t("troubleshoot.input_at_ground_check_voltage") : t("troubleshoot.input_saturated_use_attenuation_12db")) : undefined };
    }
    const text = typeof v === "boolean" ? (c.domain === "binary_sensor" ? (v ? t("troubleshoot.active") : t("troubleshoot.inactive")) : v ? t("common.on") : t("common.off")) : typeof v === "object" ? ((v as { on?: boolean }).on ? t("common.on") : t("common.off")) : String(v);
    return { id, title, state: "ok" as StepState, detail: t("troubleshoot.live_state", { text }) };
  });
  return { id: "gpio", kind: "gpio", title: t("troubleshoot.gpio_analog_pwm"), subtitle: t("troubleshoot.direct", { length: comps.length }), steps };
}

function powerSection(snap: LiveSnapshot): Section {
  const steps: Step[] = [];
  const live = snap.status === "prêt";
  steps.push(
    live
      ? { id: "api", title: t("troubleshoot.board_connection"), state: "ok", detail: t("troubleshoot.native_api_live") }
      : { id: "api", title: t("troubleshoot.board_connection"), state: snap.status === "connexion" || snap.status === "connecté" ? "wait" : "fail", detail: snap.status === "sans-adresse" ? t("troubleshoot.ip_address_unknown") : t("troubleshoot.status", { status: snap.status }), action: snap.status === "connexion" ? undefined : t("troubleshoot.check_that_board_powered_wi") },
  );
  const rssiE = findEntity(snap, (e) => e.domain === "sensor" && (/wifi_signal|signal_wi/.test(e.objectId) || /signal wi-?fi|wifi signal|rssi/.test(norm(e.name))));
  const rssi = numberOf(snap, rssiE);
  steps.push(
    rssi == null
      ? { id: "rssi", title: t("troubleshoot.wi_fi_signal_rssi"), state: live && snap.liveForMs >= SETTLE_MS ? "warn" : "wait", detail: rssiE ? t("troubleshoot.waiting_reading_every_60") : t("troubleshoot.no_wifi_signal_sensor"), fix: rssiE ? undefined : { kind: "diagnostic", label: t("common.start_diagnostic_mode") } }
      : rssi >= -70
        ? { id: "rssi", title: t("troubleshoot.wi_fi_signal_rssi"), state: "ok", detail: t("troubleshoot.dbm_good", { p0: Math.round(rssi) }) }
        : rssi >= -85
          ? { id: "rssi", title: t("troubleshoot.wi_fi_signal_rssi"), state: "warn", detail: t("troubleshoot.dbm_weak", { p0: Math.round(rssi) }), action: t("troubleshoot.move_board_closer_access_point_2") }
          : { id: "rssi", title: t("troubleshoot.wi_fi_signal_rssi"), state: "fail", detail: t("troubleshoot.dbm_very_weak_disconnects_likely", { p0: Math.round(rssi) }), action: t("troubleshoot.move_board_closer_access_point") },
  );
  const upE = findEntity(snap, (e) => e.domain === "sensor" && /uptime/.test(e.objectId + norm(e.name)));
  const up = numberOf(snap, upE);
  const hist = upE ? snap.history?.[upE.key] || [] : [];
  const rebooted = hist.some(([, v], i) => i > 0 && v < hist[i - 1][1]);
  steps.push(
    up == null
      ? { id: "uptime", title: "Uptime", state: "wait", detail: upE ? t("common.waiting") : t("troubleshoot.no_uptime_sensor_added_by") }
      : rebooted
        ? { id: "uptime", title: "Uptime", state: "warn", detail: t("troubleshoot.board_rebooted_while_being_observed", { p0: Math.round(up) }), action: t("troubleshoot.reboots_power_supply_too_weak") }
        : { id: "uptime", title: "Uptime", state: "ok", detail: t("troubleshoot.without_reboot", { p0: up >= 3600 ? `${Math.floor(up / 3600)} h ${Math.floor((up % 3600) / 60)} min` : `${Math.round(up)} s` }) },
  );
  const reasonE = findEntity(snap, /cause du redemarrage|reset reason|reset_reason/, "text_sensor");
  const reason = valueOf(snap, reasonE);
  if (typeof reason === "string" && reason) {
    const brown = /brownout/i.test(reason);
    const crash = /panic|exception|watchdog|wdt/i.test(reason);
    const culprit = crash ? watchdogCulprit(snap.logs) : null;
    steps.push({
      id: "reset",
      title: t("troubleshoot.last_reboot_cause"),
      state: brown ? "fail" : crash ? "warn" : "ok",
      detail: culprit ? t("troubleshoot.watchdog_culprit", { reason, line: culprit.line }) : reason,
      action: brown ? t("troubleshoot.brownout_sturdier_5_v_supply") : culprit ? t(culprit.hint as any) : crash ? t("troubleshoot.crash_check_logs_right_before") : undefined,
    });
  }
  return { id: "power", kind: "power", title: t("troubleshoot.power_network"), subtitle: t("troubleshoot.rssi_uptime_reboots"), steps };
}

/**
 * Watchdog : dernière ligne de log qui montre une tâche bloquée avant le redémarrage
 * (« took a long time », requête HTTP, ld24xx qui sature…), avec le conseil associé.
 */
export function watchdogCulprit(logs: { message: string }[]): { line: string; hint: string } | null {
  const rules: [RegExp, string][] = [
    [/http_request|took a long time.*http|interval took a long time/i, "troubleshoot.watchdog_http_hint"],
    [/ld24\d\d.*(took a long time|exceeded|overflow)/i, "troubleshoot.watchdog_uart_hint"],
    [/uart.*(overflow|full)|rx buffer/i, "troubleshoot.watchdog_uart_hint"],
    [/took a long time|blocking|task_wdt|wdt/i, "troubleshoot.watchdog_generic_hint"],
  ];
  for (let i = logs.length - 1; i >= 0; i--) {
    const m = logs[i].message;
    for (const [re, hint] of rules) if (re.test(m)) return { line: m.replace(/\s+/g, " ").trim().slice(0, 160), hint };
  }
  return null;
}

/** Composants radar UART : capteurs qui doivent publier quand des trames valides arrivent. */
const RADAR_UART = new Set(["ld2450", "ld2451", "ld2410", "ld2412", "ld2420"]);

/** Firmware normal (sans mode diagnostic) : le radar publie-t-il ? Sinon flux corrompu ou absent. */
function radarPublishSteps(platform: string, snap: LiveSnapshot, settled: boolean, swap?: Fix): Step[] {
  const tag = platform.toLowerCase();
  const ents = snap.entities.filter((e) => (e.domain === "sensor" || e.domain === "binary_sensor") && norm(`${e.objectId} ${e.name}`).includes(tag));
  if (!ents.length) return [];
  const withValue = ents.filter((e) => {
    const v = snap.values[e.key]?.value;
    return v !== null && v !== undefined && !(typeof v === "number" && Number.isNaN(v));
  });
  const noReply = snap.logs.some((l) => new RegExp(`${tag}.*firmware version: 0\\.00`, "i").test(l.message.replace(/\n/g, " ")));
  const garbage = snap.logs.filter((l) => new RegExp(`${tag}.*(max command length exceeded|invalid|checksum)`, "i").test(l.message)).length;
  const count = findEntity(snap, (e) => e.domain === "sensor" && norm(`${e.objectId} ${e.name}`).includes(tag) && /^(cibles|targets?|target count)\b/.test(norm(e.name)));
  const n = numberOf(snap, count);
  if (withValue.length) {
    return [{ id: "radar", title: t("troubleshoot.radar_publishes"), state: "ok", detail: t("troubleshoot.radar_publishes_detail", { n: withValue.length, total: ents.length, targets: n ?? "—" }) }];
  }
  if (!settled) return [{ id: "radar", title: t("troubleshoot.radar_publishes"), state: "wait", detail: t("troubleshoot.waiting_first_frames") }];
  return [
    {
      id: "radar",
      title: t("troubleshoot.radar_publishes"),
      state: "fail",
      detail: t("troubleshoot.radar_silent_detail", { platform: platform.toUpperCase(), p1: noReply ? t("troubleshoot.radar_no_reply") : "", p2: garbage ? t("troubleshoot.radar_garbage", { garbage }) : "" }),
      action: t("troubleshoot.stream_corrupted_action"),
    },
    // Flux illisible ou module muet : RX/TX croisés à l'envers est la cause n°1 → correctif en un clic.
    ...(swap && (garbage > 0 || noReply)
      ? [{ id: "swap", title: t("troubleshoot.uart_swapped_title"), state: "fail" as StepState, detail: t("troubleshoot.uart_swapped_detail", { p0: garbage }), action: t("troubleshoot.uart_swap_fix"), fix: { ...swap, label: t("troubleshoot.uart_swap_fix") } as Fix }]
      : []),
  ];
}

/** Checklist complète : alimentation d'abord, puis un bloc par bus et les GPIO directs. */
export function buildChecklist(model: EsphomeModel, snap: LiveSnapshot, options: { diagUartBus?: string | null } = {}): Section[] {
  const out: Section[] = [powerSection(snap)];
  const diag = parseDiagUart(valueOf(snap, findEntity(snap, (e) => e.domain === "text_sensor" && e.name === "Diag UART")));
  const uarts = model.buses.filter((b) => b.kind === "uart");
  const probed = uarts.find((b) => options.diagUartBus != null && b.id === options.diagUartBus) ?? uarts.find((b) => b.rx?.gpio != null && b.tx?.gpio != null);
  model.buses.forEach((bus) => {
    if (bus.kind === "uart") out.push(uartSection(model, bus, snap, bus === probed ? diag : null));
    else if (bus.kind === "i2c") out.push(i2cSection(model, bus, snap));
    else if (bus.kind === "one_wire") out.push(oneWireSection(model, bus, snap));
  });
  const gpio = gpioSection(model, snap);
  if (gpio) out.push(gpio);
  // Le plus grave d'abord (tri stable) : la carte injoignable reste en tête, sinon les échecs remontent.
  const rank: Record<StepState, number> = { fail: 0, warn: 1, wait: 2, ok: 3 };
  if (sectionState(out[0]) === "fail") return out;
  return out.map((s, i) => ({ s, i })).sort((a, b) => rank[sectionState(a.s)] - rank[sectionState(b.s)] || a.i - b.i).map((x) => x.s);
}

/** État global d'une section : le pire de ses étapes. */
export function sectionState(s: Section): StepState {
  const rank: Record<StepState, number> = { ok: 0, wait: 1, warn: 2, fail: 3 };
  return s.steps.reduce<StepState>((w, st) => (rank[st.state] > rank[w] ? st.state : w), "ok");
}

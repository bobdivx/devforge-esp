/**
 * Règles de l'assistant « Dépannage » : une checklist par composant, adaptée à son bus, calculée
 * à partir du modèle YAML (esphome-model) et de l'état en direct de l'API native (flux SSE).
 * Fonctions pures : testées sans navigateur (scripts/test-troubleshoot.mjs).
 */
import type { Bus, EsphomeModel, ModelComponent } from "./esphome-model";
import { EXPECTED_BAUD, UART_TEST_BAUDS } from "./diagnostic-yaml";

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
  const swap: Fix | undefined = rx != null && tx != null ? { kind: "uart", label: "Inverser rx_pin et tx_pin", busId: bus.id, rx: tx, tx: rx } : undefined;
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
        ? { id: "dir", title: "Sens TX → RX", state: "ok", detail: `Le module émet bien vers GPIO${rx} (RX de l'ESP) : ${onRx} octets.` }
        : onTx > 0
          ? { id: "dir", title: "Sens TX → RX", state: "fail", detail: `Activité détectée sur GPIO${tx} alors que le RX est configuré sur GPIO${rx} : inverser ?`, action: "Inverser rx_pin et tx_pin", fix: swap }
          : { id: "dir", title: "Sens TX → RX", state: settled ? "fail" : "wait", detail: settled ? `Aucun octet ni sur GPIO${rx} ni sur GPIO${tx}.` : "Écoute des deux broches…", action: settled ? "Vérifier l'alimentation 5 V, la masse commune et le fil TX du module." : undefined },
    );
    const tested = new Set(diag.combos.filter((c) => c.bytes > 0 || c.frames > 0).map((c) => c.baud));
    steps.push(
      best
        ? best.rx === rx && best.baud === baud
          ? { id: "auto", title: "Auto-détection", state: "ok", detail: `Réglage actuel confirmé : RX GPIO${rx}, ${baud} bauds, ${best.frames} trames valides.` }
          : {
              id: "auto",
              title: "Auto-détection",
              state: "fail",
              detail: `Trames valides avec RX GPIO${best.rx}, TX GPIO${best.tx}, ${best.baud} bauds (${best.frames} trames).`,
              action: `Passer à RX GPIO${best.rx} / TX GPIO${best.tx} à ${best.baud} bauds`,
              fix: { kind: "uart", label: "Appliquer ce réglage", busId: bus.id, rx: best.rx, tx: best.tx, baud: best.baud },
            }
        : { id: "auto", title: "Auto-détection", state: tested.size >= 2 || settled ? "warn" : "wait", detail: `Essai des débits ${diag.combos.map((c) => c.baud).filter((b, i, a) => a.indexOf(b) === i).join(", ")} sur les deux broches${diag.testing ? ` (en cours : ${diag.testing})` : ""} ; aucune trame reconnue pour l'instant.` },
    );
  } else if (bytes == null) {
    steps.push({
      id: "bytes",
      title: "Octets reçus",
      state: settled ? "warn" : "wait",
      detail: settled ? "Ce composant ne publie pas de compteur d'octets." : "Lecture des compteurs…",
      action: settled ? "Lancer le mode diagnostic : écoute des deux broches et auto-détection du débit." : undefined,
      fix: settled ? { kind: "diagnostic", label: "Lancer le mode diagnostic" } : undefined,
    });
  } else {
    const flowing = (recent ?? 0) > 0 || (recent == null && bytes > 0);
    steps.push(
      flowing
        ? { id: "bytes", title: "Octets reçus", state: "ok", detail: `${bytes} octets reçus${recent != null ? ` (+${recent} récemment)` : ""}.` }
        : {
            id: "bytes",
            title: "Octets reçus",
            state: settled ? "fail" : "wait",
            detail: settled ? `Aucun octet reçu sur GPIO${rx ?? "?"}${bytes ? ` depuis un moment (${bytes} au total)` : ""}.` : "En attente des premiers octets…",
            action: settled ? "Vérifier : TX du module → RX de l'ESP, masse commune, alimentation 5 V. Fils croisés à l'envers ? Inverser rx_pin et tx_pin." : undefined,
            fix: settled ? swap : undefined,
          },
    );
    if (ok != null) {
      steps.push(
        ok > 0
          ? { id: "frames", title: "Trames valides", state: "ok", detail: `${ok} trames décodées.` }
          : bytes > 0
            ? { id: "frames", title: "Trames valides", state: settled ? "fail" : "wait", detail: "Des octets arrivent mais aucune trame n'est reconnue : débit probablement incorrect.", action: `Essayer ${altBaud(baud)} bauds`, fix: { kind: "uart", label: `Passer à ${altBaud(baud)} bauds`, busId: bus.id, baud: altBaud(baud) } }
            : { id: "frames", title: "Trames valides", state: "wait", detail: "Pas encore d'octets à décoder." },
      );
    }
    if (ok != null && bad != null && ok + bad > 0) {
      const ratio = bad / (ok + bad);
      steps.push(
        ratio <= 0.05
          ? { id: "bad", title: "Trames invalides", state: "ok", detail: `${bad} invalide(s) sur ${ok + bad} (${Math.round(ratio * 100)} %).` }
          : { id: "bad", title: "Trames invalides", state: ratio > 0.5 ? "fail" : "warn", detail: `${bad} invalide(s) sur ${ok + bad} (${Math.round(ratio * 100)} %).`, action: "Raccourcir les fils, relier les masses, éloigner des sources de parasites ; vérifier le débit." },
      );
    }
    steps.push(
      flowing
        ? { id: "dir", title: "Sens TX → RX", state: "ok", detail: `TX du module → GPIO${rx} (RX de l'ESP) : correct.` }
        : { id: "dir", title: "Sens TX → RX", state: settled ? "warn" : "wait", detail: `Le TX du module doit aller sur GPIO${rx} (RX de l'ESP) et son RX sur GPIO${tx}.`, action: settled ? "Inverser rx_pin et tx_pin, ou lancer le mode diagnostic pour voir où il émet." : undefined, fix: settled ? swap : undefined },
    );
  }

  const expected = EXPECTED_BAUD[platform];
  steps.push(
    expected && baud !== expected
      ? { id: "baud", title: "Débit", state: "warn", detail: `${baud ?? "?"} bauds configurés ; ${platform} parle d'habitude à ${expected} bauds.`, action: `Essayer ${expected} bauds`, fix: { kind: "uart", label: `Passer à ${expected} bauds`, busId: bus.id, baud: expected } }
      : { id: "baud", title: "Débit", state: "ok", detail: `${baud ?? "?"} bauds${expected ? " (valeur attendue)" : ""}.` },
  );

  // Profil radar (LD2451) : réglage renvoyé par le composant.
  const cfg = findEntity(snap, /reglage radar|radar config|radar_config/, "text_sensor");
  const cfgText = valueOf(snap, cfg);
  if (typeof cfgText === "string" && cfgText) {
    const failed = /echec|échec|fail|sans reponse|sans réponse/i.test(cfgText);
    steps.push({ id: "profile", title: "Profil du radar", state: failed ? "fail" : "ok", detail: cfgText, action: failed ? `Le radar n'acquitte pas : vérifier le fil TX de l'ESP (GPIO${tx}) → RX du radar.` : undefined });
  }

  return {
    id: `uart-${bus.id ?? "0"}`,
    kind: "uart",
    title: `UART · ${consumers.find((c) => c.domain === "component")?.platform.toUpperCase() || label(consumers[0] ?? ({ platform: "périphérique" } as ModelComponent))}`,
    subtitle: `RX GPIO${rx ?? "?"} · TX GPIO${tx ?? "?"} · ${baud ?? "?"} bauds`,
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
      title: "Scan du bus",
      state: settled ? "warn" : "wait",
      detail: settled ? "Aucun résultat de scan dans les logs." : "Lecture des logs de démarrage…",
      action: settled ? "Lancer le mode diagnostic (scan: true) pour lister les adresses présentes." : undefined,
      fix: settled ? { kind: "diagnostic", label: "Lancer le mode diagnostic" } : undefined,
    });
  } else if (!scan.length) {
    steps.push({ id: "scan", title: "Scan du bus", state: "fail", detail: "Aucun périphérique ne répond sur le bus.", action: `SDA (GPIO${bus.sda?.gpio ?? "?"}) et SCL (GPIO${bus.scl?.gpio ?? "?"}) inversés ? Alimentation 3,3 V et masse ? Pull-up 4,7 kΩ si le module n'en a pas.` });
  } else {
    steps.push({ id: "scan", title: "Scan du bus", state: "ok", detail: `Adresse(s) trouvée(s) : ${scan.join(", ")}.` });
  }
  for (const c of comps) {
    const expected = hex2(c.address || DEFAULT_I2C[c.platform] || "");
    const name = label(c);
    if (scan && expected && /^0x/.test(expected)) {
      if (scan.includes(expected)) steps.push({ id: `addr-${c.domain}-${c.index}`, title: `Adresse ${name}`, state: "ok", detail: `${expected} présente sur le bus.` });
      else {
        const other = scan.find((a) => !comps.some((x) => hex2(x.address || DEFAULT_I2C[x.platform] || "") === a));
        steps.push(
          other
            ? { id: `addr-${c.domain}-${c.index}`, title: `Adresse ${name}`, state: "fail", detail: `Adresse ${other} trouvée au lieu de ${expected}.`, action: `Utiliser l'adresse ${other}`, fix: { kind: "i2c_address", label: `Passer à ${other}`, component: { domain: c.domain, platform: c.platform, index: c.index }, address: other } }
            : { id: `addr-${c.domain}-${c.index}`, title: `Adresse ${name}`, state: "fail", detail: `${expected} absente du bus.`, action: "Vérifier le câblage et l'alimentation de ce module." },
        );
      }
    }
    const e = c.name ? findEntity(snap, (x) => x.name === c.name) : undefined;
    if (e) {
      const v = valueOf(snap, e);
      steps.push(
        typeof v === "number" && Number.isFinite(v)
          ? { id: `val-${c.domain}-${c.index}`, title: `Mesure ${name}`, state: "ok", detail: `${Math.round(v * 100) / 100}${e.unit ? ` ${e.unit}` : ""}.` }
          : { id: `val-${c.domain}-${c.index}`, title: `Mesure ${name}`, state: settled ? "warn" : "wait", detail: settled ? "Pas de valeur valide." : "En attente d'une mesure…" },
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
    steps.push({ id: "probes", title: "Sondes détectées", state: settled ? "warn" : "wait", detail: settled ? "Liste des sondes inconnue." : "Lecture…", action: settled ? "Lancer le mode diagnostic pour lister les adresses du bus." : undefined, fix: settled ? { kind: "diagnostic", label: "Lancer le mode diagnostic" } : undefined });
  } else if (!found.length) {
    steps.push({ id: "probes", title: "Sondes détectées", state: "fail", detail: `Aucune sonde sur GPIO${pin ?? "?"}.`, action: "Ajouter une pull-up de 4,7 kΩ entre DATA et 3,3 V ; vérifier l'ordre des fils (rouge 3,3 V, noir masse, jaune DATA)." });
  } else {
    steps.push({ id: "probes", title: "Sondes détectées", state: found.length >= comps.length ? "ok" : "warn", detail: `${found.length} sonde(s) : ${found.join(", ")}${comps.length > found.length ? ` (${comps.length} attendue(s))` : ""}.`, action: comps.length > found.length ? "Une sonde manque : vérifier sa soudure et la pull-up 4,7 kΩ." : undefined });
  }
  steps.push({ id: "pullup", title: "Pull-up DATA", state: found?.length ? "ok" : "warn", detail: found?.length ? "Le bus répond : pull-up en place." : "Le 1-Wire exige une résistance de 4,7 kΩ entre DATA et 3,3 V." });
  for (const c of comps) {
    const e = c.name ? findEntity(snap, (x) => x.name === c.name) : undefined;
    const v = valueOf(snap, e);
    if (!e) continue;
    steps.push(
      typeof v === "number" && v !== 85 && v !== -127 && Number.isFinite(v)
        ? { id: `val-${c.index}`, title: label(c), state: "ok", detail: `${Math.round(v * 10) / 10}${e.unit ? ` ${e.unit}` : ""}.` }
        : { id: `val-${c.index}`, title: label(c), state: settled ? "warn" : "wait", detail: v === 85 || v === -127 ? `Valeur ${v} : lecture ratée (alimentation ou pull-up).` : "Pas encore de mesure." },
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
    const kind = c.platform === "adc" ? "Entrée analogique" : /ledc|pwm/.test(c.platform) ? "PWM" : c.domain === "binary_sensor" ? "Entrée" : "Sortie";
    const e = c.name ? findEntity(snap, (x) => x.name === c.name) : undefined;
    const v = valueOf(snap, e);
    const id = `gpio-${c.domain}-${c.index}`;
    const title = `${name} · ${kind} GPIO${gpio}`;
    if (!e) {
      return c.domain === "output"
        ? { id, title, state: "ok" as StepState, detail: "Sortie pilotée par une lumière ou un ventilateur : pas d'état propre." }
        : { id, title, state: (settled ? "warn" : "wait") as StepState, detail: settled ? "Entité absente de la carte : le firmware flashé correspond-il au YAML ?" : "Lecture…" };
    }
    if (v == null) return { id, title, state: (settled ? "warn" : "wait") as StepState, detail: "Pas encore de valeur." };
    if (c.platform === "adc" && typeof v === "number") {
      const sat = v >= 3.1 || v <= 0.02;
      return { id, title, state: (sat ? "warn" : "ok") as StepState, detail: `${Math.round(v * 1000) / 1000}${e.unit ? ` ${e.unit}` : ""}`, action: sat ? (v <= 0.02 ? "Entrée à la masse : vérifier le pont diviseur et le fil." : "Entrée saturée : utiliser attenuation: 12db ou un pont diviseur.") : undefined };
    }
    const text = typeof v === "boolean" ? (c.domain === "binary_sensor" ? (v ? "Actif" : "Inactif") : v ? "Allumé" : "Éteint") : typeof v === "object" ? ((v as { on?: boolean }).on ? "Allumé" : "Éteint") : String(v);
    return { id, title, state: "ok" as StepState, detail: `État en direct : ${text}.` };
  });
  return { id: "gpio", kind: "gpio", title: "GPIO, analogique et PWM", subtitle: `${comps.length} broche(s) directe(s)`, steps };
}

function powerSection(snap: LiveSnapshot): Section {
  const steps: Step[] = [];
  const live = snap.status === "prêt";
  steps.push(
    live
      ? { id: "api", title: "Connexion à la carte", state: "ok", detail: "API native en direct." }
      : { id: "api", title: "Connexion à la carte", state: snap.status === "connexion" || snap.status === "connecté" ? "wait" : "fail", detail: snap.status === "sans-adresse" ? "Adresse IP inconnue." : `État : ${snap.status}.`, action: snap.status === "connexion" ? undefined : "Vérifier que la carte est alimentée et sur le Wi-Fi ; détecter son adresse depuis l'onglet Live." },
  );
  const rssiE = findEntity(snap, (e) => e.domain === "sensor" && (/wifi_signal|signal_wi/.test(e.objectId) || /signal wi-?fi|wifi signal|rssi/.test(norm(e.name))));
  const rssi = numberOf(snap, rssiE);
  steps.push(
    rssi == null
      ? { id: "rssi", title: "Signal Wi-Fi (RSSI)", state: live && snap.liveForMs >= SETTLE_MS ? "warn" : "wait", detail: rssiE ? "En attente de la mesure (toutes les 60 s)." : "Pas de capteur wifi_signal.", fix: rssiE ? undefined : { kind: "diagnostic", label: "Lancer le mode diagnostic" } }
      : rssi >= -70
        ? { id: "rssi", title: "Signal Wi-Fi (RSSI)", state: "ok", detail: `${Math.round(rssi)} dBm : bon.` }
        : rssi >= -85
          ? { id: "rssi", title: "Signal Wi-Fi (RSSI)", state: "warn", detail: `${Math.round(rssi)} dBm : faible.`, action: "Rapprocher la carte du point d'accès ou orienter l'antenne." }
          : { id: "rssi", title: "Signal Wi-Fi (RSSI)", state: "fail", detail: `${Math.round(rssi)} dBm : très faible, déconnexions probables.`, action: "Rapprocher la carte du point d'accès, ou ajouter un répéteur." },
  );
  const upE = findEntity(snap, (e) => e.domain === "sensor" && /uptime/.test(e.objectId + norm(e.name)));
  const up = numberOf(snap, upE);
  const hist = upE ? snap.history?.[upE.key] || [] : [];
  const rebooted = hist.some(([, v], i) => i > 0 && v < hist[i - 1][1]);
  steps.push(
    up == null
      ? { id: "uptime", title: "Uptime", state: "wait", detail: upE ? "En attente…" : "Pas de capteur uptime (ajouté par le mode diagnostic)." }
      : rebooted
        ? { id: "uptime", title: "Uptime", state: "warn", detail: `La carte a redémarré pendant l'observation (uptime ${Math.round(up)} s).`, action: "Redémarrages : alimentation trop faible (câble USB, 5 V), ou plantage (voir les logs)." }
        : { id: "uptime", title: "Uptime", state: "ok", detail: `${up >= 3600 ? `${Math.floor(up / 3600)} h ${Math.floor((up % 3600) / 60)} min` : `${Math.round(up)} s`} sans redémarrage.` },
  );
  const reasonE = findEntity(snap, /cause du redemarrage|reset reason|reset_reason/, "text_sensor");
  const reason = valueOf(snap, reasonE);
  if (typeof reason === "string" && reason) {
    const brown = /brownout/i.test(reason);
    const crash = /panic|exception|watchdog|wdt/i.test(reason);
    steps.push({ id: "reset", title: "Cause du dernier redémarrage", state: brown ? "fail" : crash ? "warn" : "ok", detail: reason, action: brown ? "Chute de tension : alimentation 5 V plus solide, câble plus court, condensateur près du module." : crash ? "Plantage : consulter les logs juste avant le redémarrage." : undefined });
  }
  return { id: "power", kind: "power", title: "Alimentation et réseau", subtitle: "RSSI, uptime, redémarrages", steps };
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

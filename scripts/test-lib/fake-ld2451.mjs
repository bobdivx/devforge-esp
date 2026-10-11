/**
 * Entités d'une fausse carte radar51 (YAML LD2451 v3) avec du trafic simulé, pour
 * fake-esphome-device.mjs : une voiture qui approche, un piéton qui s'éloigne, une voiture qui
 * s'éloigne, en boucle de 24 s. Valeurs à la résolution du radar (1 m, 1°, 1 km/h), x/y à 0,1 m,
 * NAN quand la cible est absente (comme le composant), présence maintenue 5 s.
 *   import { ld2451Entities } from "./fake-ld2451.mjs";
 *   startFakeDevice({ entities: ld2451Entities(), ... })
 */
const CYCLE_MS = 24_000;
const HOLD_MS = 5000;

/** Cibles à l'instant `t` (ms) : { d, a, v, approaching }. */
export function trafficAt(t) {
  const s = (t % CYCLE_MS) / 1000;
  const out = [];
  const lerp = (a, b, k) => a + (b - a) * k;
  if (s < 8) out.push({ d: lerp(60, 4, s / 8), a: lerp(25, -12, s / 8), v: 25 + Math.round(Math.sin(s) * 2), approaching: true });
  if (s >= 10 && s < 20) out.push({ d: lerp(3, 15, (s - 10) / 10), a: lerp(-42, -34, (s - 10) / 10), v: 4 + (Math.round(s) % 2), approaching: false });
  if (s >= 13 && s < 21) out.push({ d: lerp(5, 55, (s - 13) / 8), a: lerp(8, 36, (s - 13) / 8), v: 22 + Math.round(Math.cos(s) * 2), approaching: false });
  return out.map((x) => ({ ...x, d: Math.round(x.d), a: Math.round(x.a) }));
}

function lastSeen(t) {
  // Dernier instant (≤ t) où au moins une cible était présente, au pas de 250 ms.
  for (let k = 0; k <= HOLD_MS; k += 250) if (trafficAt(t - k).length) return t - k;
  return null;
}

export function ld2451Entities({ range = 60 } = {}) {
  let bytes = 0;
  let frames = 0;
  const now = () => Date.now();
  const tgt = (i) => trafficAt(now())[i];
  const S = (objectId, name, value, extra = {}) => ({ type: "Sensor", objectId, name, value, ...extra });
  const field = (i, f) => () => {
    const x = tgt(i);
    if (!x) return NaN;
    const rad = (x.a * Math.PI) / 180;
    if (f === "d") return x.d;
    if (f === "v") return x.v;
    if (f === "a") return x.a;
    if (f === "x") return Math.round(x.d * Math.sin(rad) * 10) / 10;
    return Math.round(x.d * Math.cos(rad) * 10) / 10;
  };
  const targets = [0, 1, 2, 3, 4].flatMap((i) => {
    const n = i + 1;
    const off = n > 1 ? { disabled: true } : {};
    return [
      S(`cible_${n}_distance`, `Cible ${n} distance`, field(i, "d"), { unit: "m", decimals: 0, deviceClass: "distance", ...off }),
      S(`cible_${n}_vitesse`, `Cible ${n} vitesse`, field(i, "v"), { unit: "km/h", decimals: 0, deviceClass: "speed", ...off }),
      S(`cible_${n}_angle`, `Cible ${n} angle`, field(i, "a"), { unit: "°", decimals: 0, ...off }),
      S(`cible_${n}_x`, `Cible ${n} X`, field(i, "x"), { unit: "m", decimals: 1, deviceClass: "distance", ...off }),
      S(`cible_${n}_y`, `Cible ${n} Y`, field(i, "y"), { unit: "m", decimals: 1, deviceClass: "distance", ...off }),
      { type: "TextSensor", objectId: `cible_${n}_sens`, name: `Cible ${n} sens`, value: () => (tgt(i) ? (tgt(i).approaching ? "approche" : "s'éloigne") : "aucune"), ...off },
    ];
  });
  return [
    { type: "BinarySensor", objectId: "pr_sence_ld2451", name: "Présence LD2451", deviceClass: "presence", value: () => lastSeen(now()) != null },
    {
      type: "BinarySensor",
      objectId: "cible_qui_approche_ld2451",
      name: "Cible qui approche LD2451",
      deviceClass: "motion",
      value: () => {
        for (let k = 0; k <= HOLD_MS; k += 250) if (trafficAt(now() - k).some((x) => x.approaching)) return true;
        return false;
      },
    },
    S("cibles_ld2451", "Cibles LD2451", () => trafficAt(now()).length, { decimals: 0 }),
    ...targets,
    S("ld2451_octets_re_us", "LD2451 octets reçus", () => (bytes += 120), { decimals: 0, category: 2 }),
    S("ld2451_trames_valides", "LD2451 trames valides", () => (frames += 10), { decimals: 0, category: 2 }),
    S("ld2451_trames_invalides", "LD2451 trames invalides", () => 0, { decimals: 0, category: 2 }),
    { type: "TextSensor", objectId: "ld2451_r_glage_radar", name: "LD2451 réglage radar", value: () => `OK : portée ${range} m, les deux sens, vitesse min 0 km/h, maintien 5 s`, category: 2 },
    S("signal_wi_fi", "Signal Wi-Fi", () => -61, { unit: "dBm", decimals: 0, category: 2 }),
    { type: "Switch", objectId: "d_tection_activ_e", name: "Détection activée", state: true },
    { type: "Number", objectId: "d_lai_sans_cible", name: "Délai sans cible", unit: "s", min: 0, max: 120, step: 1, category: 1, state: 5 },
    { type: "Number", objectId: "port_e_max", name: "Portée max", unit: "m", min: 10, max: 100, step: 1, category: 1, state: range },
    { type: "Number", objectId: "vitesse_min", name: "Vitesse min", unit: "km/h", min: 0, max: 120, step: 1, category: 1, state: 0 },
    { type: "Select", objectId: "direction", name: "Direction", options: ["Approche", "Éloignement", "Les deux"], category: 1, state: "Les deux" },
    { type: "Button", objectId: "r_appliquer_le_profil", name: "Réappliquer le profil", category: 1 },
  ];
}

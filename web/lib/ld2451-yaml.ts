/**
 * Bloc YAML LD2451 v3 partagé par le générateur (esphome-yaml.ts) et la mise à jour automatique
 * (yaml-updates.ts) : cibles 1 à 5 et entités Home Assistant de réglage en direct.
 *
 * Les réglages en direct sont des entités template qui appellent le composant
 * (components/ld2451) : set_enabled(), set_max_distance(), set_direction(), set_min_speed(),
 * set_no_target_delay() puis update_profile() (profil renvoyé au radar sans recompiler).
 * Sans dépendance : utilisable côté navigateur et serveur.
 */

export const LD2451_MAX_TARGETS = 5;

/** Réglages de départ des entités (repris du hub `ld2451:` du YAML). */
export interface Ld2451Settings {
  maxDistance: number;
  direction: "approaching" | "away" | "both";
  minSpeed: number;
  noTargetDelay: number;
}

export const LD2451_DEFAULTS: Ld2451Settings = { maxDistance: 100, direction: "both", minSpeed: 0, noTargetDelay: 5 };

/** Options du select « Direction » (index → valeur radar : 1 approche, 0 éloignement, 2 les deux). */
export const DIRECTION_OPTIONS = ["Approche", "Éloignement", "Les deux"] as const;
const DIRECTION_OPTION: Record<Ld2451Settings["direction"], string> = { approaching: "Approche", away: "Éloignement", both: "Les deux" };

/** ids des entités de réglage (servent aussi à détecter qu'elles existent déjà). */
export const LD2451_CONTROL_IDS = {
  detection: "ld2451_detection",
  noTargetDelay: "ld2451_no_target_delay",
  maxDistance: "ld2451_max_distance",
  minSpeed: "ld2451_min_speed",
  direction: "ld2451_direction",
  reapply: "ld2451_reapply_profile",
} as const;

const q = (s: string) => JSON.stringify(s);

/** Champs publiés pour chaque cible (clé du composant → libellé). */
export const TARGET_SENSOR_FIELDS: [string, string][] = [
  ["distance", "distance"],
  ["speed", "vitesse"],
  ["angle", "angle"],
  ["x", "X"],
  ["y", "Y"],
];

/** Lignes `target_N:` d'un élément `sensor: - platform: ld2451` (clés à `pad`). Cibles 2 à 5 désactivées par défaut dans HA. */
export function targetSensorLines(pad: string, n: number, suffix = ""): string[] {
  const off = n > 1 ? [`${pad}    disabled_by_default: true`] : [];
  return [`${pad}target_${n}:`, ...TARGET_SENSOR_FIELDS.flatMap(([key, label]) => [`${pad}  ${key}:`, `${pad}    name: ${q(`Cible ${n} ${label}${suffix}`)}`, ...off])];
}

export function targetFieldLines(pad: string, n: number, key: string, label: string, suffix = ""): string[] {
  return [`${pad}  ${key}:`, `${pad}    name: ${q(`Cible ${n} ${label}${suffix}`)}`, ...(n > 1 ? [`${pad}    disabled_by_default: true`] : [])];
}

/** Lignes `target_N: direction:` d'un élément `text_sensor: - platform: ld2451`. */
export function targetDirectionLines(pad: string, n: number, suffix = ""): string[] {
  return [`${pad}target_${n}:`, `${pad}  direction:`, `${pad}    name: ${q(`Cible ${n} sens${suffix}`)}`, ...(n > 1 ? [`${pad}    disabled_by_default: true`] : [])];
}

/** Éléments de liste (« - » à 2 espaces) des entités de réglage, par domaine. */
export function ld2451ControlItems(hub: string, s: Ld2451Settings = LD2451_DEFAULTS): Record<"switch" | "number" | "select" | "button", string[][]> {
  const call = (body: string[]) => ["      - lambda: |-", ...body.map((l) => `          ${l}`)];
  const number = (id: string, name: string, icon: string, unit: string, min: number, max: number, initial: number, setter: string): string[] => [
    "  - platform: template",
    `    id: ${id}`,
    `    name: ${q(name)}`,
    `    icon: ${q(icon)}`,
    "    entity_category: config",
    `    unit_of_measurement: ${q(unit)}`,
    `    min_value: ${min}`,
    `    max_value: ${max}`,
    "    step: 1",
    "    mode: box",
    "    optimistic: true",
    "    restore_value: true",
    `    initial_value: ${initial}`,
    "    on_value:",
    ...call([`id(${hub}).${setter}((uint8_t) x);`, `id(${hub}).update_profile();`]),
  ];
  return {
    switch: [
      [
        "  # Détection coupée : présence forcée à off, plus rien n'est publié.",
        "  - platform: template",
        `    id: ${LD2451_CONTROL_IDS.detection}`,
        `    name: ${q("Détection activée")}`,
        `    icon: ${q("mdi:radar")}`,
        "    optimistic: true",
        "    restore_mode: RESTORE_DEFAULT_ON",
        "    on_turn_on:",
        ...call([`id(${hub}).set_enabled(true);`]),
        "    on_turn_off:",
        ...call([`id(${hub}).set_enabled(false);`]),
      ],
    ],
    number: [
      number(LD2451_CONTROL_IDS.noTargetDelay, "Délai sans cible", "mdi:timer-sand", "s", 0, 120, s.noTargetDelay, "set_no_target_delay"),
      number(LD2451_CONTROL_IDS.maxDistance, "Portée max", "mdi:signal-distance-variant", "m", 10, 100, Math.min(100, Math.max(10, s.maxDistance)), "set_max_distance"),
      number(LD2451_CONTROL_IDS.minSpeed, "Vitesse min", "mdi:speedometer-slow", "km/h", 0, 120, s.minSpeed, "set_min_speed"),
    ],
    select: [
      [
        "  - platform: template",
        `    id: ${LD2451_CONTROL_IDS.direction}`,
        `    name: ${q("Direction")}`,
        `    icon: ${q("mdi:arrow-left-right")}`,
        "    entity_category: config",
        `    options: [${DIRECTION_OPTIONS.map(q).join(", ")}]`,
        `    initial_option: ${q(DIRECTION_OPTION[s.direction])}`,
        "    optimistic: true",
        "    restore_value: true",
        "    on_value:",
        // Index de l'option : 0 approche (radar 1), 1 éloignement (radar 0), 2 les deux (radar 2).
        ...call([`id(${hub}).set_direction(i == 0 ? 1 : (i == 1 ? 0 : 2));`, `id(${hub}).update_profile();`]),
      ],
    ],
    button: [
      [
        "  - platform: template",
        `    id: ${LD2451_CONTROL_IDS.reapply}`,
        `    name: ${q("Réappliquer le profil")}`,
        `    icon: ${q("mdi:radar")}`,
        "    entity_category: config",
        "    on_press:",
        ...call([`id(${hub}).apply_profile();`]),
      ],
    ],
  };
}

/** Lecture tolérante des réglages d'un hub (`100`, `100m`, `5s`, `both`…). */
export function parseLd2451Settings(get: (key: string) => string | null): Ld2451Settings {
  const num = (key: string, def: number) => {
    const m = String(get(key) ?? "").match(/^\s*(\d+)/);
    return m ? Number(m[1]) : def;
  };
  const dir = String(get("direction") ?? "both").trim().toLowerCase();
  return {
    maxDistance: num("max_distance", LD2451_DEFAULTS.maxDistance),
    direction: dir === "approaching" || dir === "away" ? dir : "both",
    minSpeed: num("min_speed", LD2451_DEFAULTS.minSpeed),
    noTargetDelay: num("no_target_delay", LD2451_DEFAULTS.noTargetDelay),
  };
}

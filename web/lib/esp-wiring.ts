export type BoardKind = "ESP32" | "ESP8266";

/** Profils matériels DevForgeESP (pas de HACCP). */
export type DeviceProfile =
  | "generic"
  | "temperature"
  | "actuator"
  | "multi_sensor"
  | "gateway"
  | "radar"
  | "radar2450"
  | "custom";

export interface PinOption {
  gpio: number;
  label: string;
  hint: string;
}

export interface ProfileOption {
  id: DeviceProfile;
  title: string;
  hint: string;
}

export const DEVICE_PROFILES: ProfileOption[] = [
  { id: "generic", title: "Générique", hint: "Carte ESP sans capteur dédié" },
  { id: "temperature", title: "Température", hint: "Sonde Dallas DS18B20 (OneWire)" },
  { id: "actuator", title: "Actionneur", hint: "Relais, LED, sortie GPIO" },
  { id: "multi_sensor", title: "Multi-capteurs", hint: "Plusieurs sondes OneWire" },
  { id: "gateway", title: "Passerelle", hint: "Pont Wi‑Fi / MQTT" },
  { id: "radar", title: "Radar LD2451", hint: "Cibles mobiles : distance, angle, vitesse" },
  { id: "radar2450", title: "Radar LD2450", hint: "Présence et trajectoires (3 cibles)" },
  { id: "custom", title: "Personnalisé", hint: "Réglages libres" },
];

/** Dallas optionnel : utile pour température et multi-capteurs. */
export function profileNeedsDallas(profile: DeviceProfile): boolean {
  return profile === "temperature" || profile === "multi_sensor";
}

export function profileBlurb(profile: DeviceProfile): string {
  return DEVICE_PROFILES.find((item) => item.id === profile)?.hint ?? "";
}

/** Broches OneWire raisonnables selon la carte. */
export function pinOptions(board: BoardKind): PinOption[] {
  if (board === "ESP8266") {
    return [
      { gpio: 4, label: "D2 · GPIO 4", hint: "Recommandée (OneWire)" },
      { gpio: 5, label: "D1 · GPIO 5", hint: "Alternative courante" },
      { gpio: 12, label: "D6 · GPIO 12", hint: "" },
      { gpio: 13, label: "D7 · GPIO 13", hint: "" },
      { gpio: 14, label: "D5 · GPIO 14", hint: "" },
      { gpio: 2, label: "D4 · GPIO 2", hint: "LED intégrée — à éviter si possible" },
    ];
  }
  return [
    { gpio: 4, label: "GPIO 4", hint: "Recommandée" },
    { gpio: 5, label: "GPIO 5", hint: "" },
    { gpio: 13, label: "GPIO 13", hint: "" },
    { gpio: 14, label: "GPIO 14", hint: "" },
    { gpio: 15, label: "GPIO 15", hint: "" },
    { gpio: 16, label: "GPIO 16", hint: "" },
    { gpio: 17, label: "GPIO 17", hint: "" },
    { gpio: 18, label: "GPIO 18", hint: "" },
    { gpio: 19, label: "GPIO 19", hint: "" },
    { gpio: 21, label: "GPIO 21", hint: "" },
    { gpio: 22, label: "GPIO 22", hint: "" },
    { gpio: 23, label: "GPIO 23", hint: "" },
    { gpio: 25, label: "GPIO 25", hint: "" },
    { gpio: 26, label: "GPIO 26", hint: "" },
    { gpio: 27, label: "GPIO 27", hint: "" },
    { gpio: 32, label: "GPIO 32", hint: "" },
    { gpio: 33, label: "GPIO 33", hint: "" },
  ];
}

export function pinLabel(board: BoardKind, gpio: number): string {
  const found = pinOptions(board).find((item) => item.gpio === gpio);
  if (found) return found.label;
  if (board === "ESP8266" && gpio === 17) return "A0 · ADC";
  return board === "ESP8266" ? `GPIO ${gpio}` : `GPIO ${gpio}`;
}

export function boardBlurb(board: BoardKind): string {
  if (board === "ESP8266") {
    return "NodeMCU / Wemos : broche data en D2 par défaut, MQTT en clair (1883).";
  }
  return "ESP32 DevKit : broche data en GPIO 4 par défaut, courtier en WebSocket.";
}

export const WIZARD_STEPS = [
  { id: "drivers", title: "USB" },
  { id: "board", title: "Carte" },
  { id: "components", title: "Composants" },
  { id: "wiring", title: "Câblage" },
  { id: "config", title: "Réglages" },
  { id: "flash", title: "Flash" },
  { id: "done", title: "Prêt" },
] as const;

export type WizardStepId = (typeof WIZARD_STEPS)[number]["id"];

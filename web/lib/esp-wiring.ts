import { t } from "../i18n";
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
  { id: "generic", title: t("espWiring.generic"), hint: t("espWiring.esp_board_no_dedicated_sensor") },
  { id: "temperature", title: t("common.temperature"), hint: t("espWiring.dallas_ds18b20_probe_onewire") },
  { id: "actuator", title: t("espWiring.actuator"), hint: t("espWiring.relay_led_gpio_output") },
  { id: "multi_sensor", title: t("espWiring.multi_sensor"), hint: t("espWiring.several_onewire_probes") },
  { id: "gateway", title: t("espWiring.gateway"), hint: t("espWiring.wi_fi_mqtt_bridge") },
  { id: "radar", title: t("espWiring.ld2451_radar"), hint: t("espWiring.moving_targets_distance_angle_speed") },
  { id: "radar2450", title: t("espWiring.ld2450_radar"), hint: t("espWiring.presence_trajectories_3_targets") },
  { id: "custom", title: t("espWiring.custom"), hint: t("espWiring.free_settings") },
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
      { gpio: 4, label: "D2 · GPIO 4", hint: t("espWiring.recommended_onewire") },
      { gpio: 5, label: "D1 · GPIO 5", hint: t("espWiring.common_alternative") },
      { gpio: 12, label: "D6 · GPIO 12", hint: "" },
      { gpio: 13, label: "D7 · GPIO 13", hint: "" },
      { gpio: 14, label: "D5 · GPIO 14", hint: "" },
      { gpio: 2, label: "D4 · GPIO 2", hint: t("espWiring.built_led_avoid_if_possible") },
    ];
  }
  return [
    { gpio: 4, label: "GPIO 4", hint: t("espWiring.recommended") },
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
    return t("espWiring.nodemcu_wemos_data_pin_d2");
  }
  return t("espWiring.esp32_devkit_data_pin_gpio");
}

export const WIZARD_STEPS = [
  { id: "drivers", title: "USB" },
  { id: "board", title: t("common.board") },
  { id: "components", title: t("common.components") },
  { id: "wiring", title: t("common.wiring_2") },
  { id: "config", title: t("common.settings") },
  { id: "flash", title: "Flash" },
  { id: "done", title: t("common.ready") },
] as const;

export type WizardStepId = (typeof WIZARD_STEPS)[number]["id"];

import type { DeviceProfile } from "./esp-wiring";
import { t } from "../i18n";

export interface EspPurpose {
  id: string;
  title: string;
  hint: string;
  detail: string;
  profile: DeviceProfile;
  componentIds: string[];
}

/** Usages métiers simples — point d’entrée du wizard ESP. */
export const ESP_PURPOSES: EspPurpose[] = [
  {
    id: "radar2450",
    title: t("espPurposes.presence_trajectories"),
    hint: "HLK-LD2450",
    detail: t("espPurposes.up_3_people_x_y"),
    profile: "radar2450",
    componentIds: ["wifi", "mqtt", "hlk_ld2450", "uart_bus"],
  },
  {
    id: "radar",
    title: t("espPurposes.motion_radar"),
    hint: "HLK-LD2451",
    detail: t("espPurposes.map_moving_targets_distance_angle"),
    profile: "radar",
    componentIds: ["wifi", "mqtt", "hlk_ld2451", "uart_bus"],
  },
  {
    id: "radar2412",
    title: t("espPurposes.still_presence_radar"),
    hint: "HLK-LD2412",
    detail: t("espPurposes.ld2412_detail"),
    profile: "custom",
    componentIds: ["wifi", "mqtt", "hlk_ld2412", "uart_bus"],
  },
  {
    id: "temperature",
    title: t("common.measure_temperature"),
    hint: t("espPurposes.ds18b20_probe"),
    detail: t("espPurposes.fridge_room_tank_one_onewire"),
    profile: "temperature",
    componentIds: ["wifi", "mqtt", "ds18b20", "onewire_bus"],
  },
  {
    id: "climate",
    title: t("espPurposes.temperature_humidity"),
    hint: "BME280",
    detail: t("espPurposes.bme280_detail"),
    profile: "multi_sensor",
    componentIds: ["wifi", "mqtt", "bme280", "i2c_bus"],
  },
  {
    id: "climate_aht20",
    title: t("espPurposes.temperature_humidity"),
    hint: "AHT20",
    detail: t("espPurposes.aht20_detail"),
    profile: "multi_sensor",
    componentIds: ["wifi", "mqtt", "aht20", "i2c_bus"],
  },
  {
    id: "air",
    title: t("espPurposes.air_quality"),
    hint: "CO₂ SCD40",
    detail: t("espPurposes.co_temperature_humidity_monitoring"),
    profile: "multi_sensor",
    componentIds: ["wifi", "mqtt", "scd40", "i2c_bus"],
  },
  {
    id: "actuator",
    title: t("espPurposes.drive_relay"),
    hint: t("espPurposes.relay_module"),
    detail: t("espPurposes.switch_load_off_through_relay"),
    profile: "actuator",
    componentIds: ["wifi", "mqtt", "relay"],
  },
  {
    id: "matelas365",
    title: t("espPurposes.matelas365_title"),
    hint: t("espPurposes.matelas365_hint"),
    detail: t("espPurposes.matelas365_detail"),
    profile: "generic",
    componentIds: ["wifi", "matelas365"],
  },
  {
    id: "generic",
    title: t("espPurposes.generic_node"),
    hint: t("espPurposes.board_only"),
    detail: t("espPurposes.connected_board_no_sensor_ping"),
    profile: "generic",
    componentIds: ["wifi", "mqtt"],
  },
  {
    id: "custom",
    title: t("espPurposes.i_ll_pick_hardware"),
    hint: t("espPurposes.open_catalog"),
    detail: t("espPurposes.browse_components_build_your_own"),
    profile: "custom",
    componentIds: ["wifi", "mqtt"],
  },
];

/** Usage choisi à l'étape « Usage » ; le modèle (entrée de ESP_PURPOSES) se choisit à l'étape suivante. */
export interface EspUsage {
  id: string;
  title: string;
  hint: string;
  detail: string;
  /** Modèles proposés (ids de ESP_PURPOSES). Vide = catalogue libre (étape Matériel). */
  models: string[];
}

export const ESP_USAGES: EspUsage[] = [
  { id: "presence", title: t("espPurposes.usage_presence_title"), hint: "LD2450 · LD2451 · LD2412", detail: t("espPurposes.usage_presence_detail"), models: ["radar2450", "radar", "radar2412"] },
  { id: "temperature", title: t("common.measure_temperature"), hint: "DS18B20", detail: t("espPurposes.fridge_room_tank_one_onewire"), models: ["temperature"] },
  { id: "climate", title: t("espPurposes.temperature_humidity"), hint: "BME280 · AHT20", detail: t("espPurposes.usage_climate_detail"), models: ["climate", "climate_aht20"] },
  { id: "air", title: t("espPurposes.air_quality"), hint: "SCD40", detail: t("espPurposes.co_temperature_humidity_monitoring"), models: ["air"] },
  { id: "actuator", title: t("espPurposes.drive_relay"), hint: t("espPurposes.gpio_actuator"), detail: t("espPurposes.switch_load_off_through_relay"), models: ["actuator"] },
  { id: "matelas365", title: t("espPurposes.matelas365_title"), hint: t("espPurposes.matelas365_hint"), detail: t("espPurposes.matelas365_detail"), models: ["matelas365"] },
  { id: "generic", title: t("espPurposes.generic_node"), hint: "Heartbeat", detail: t("espPurposes.connected_board_no_sensor_ping"), models: ["generic"] },
  { id: "custom", title: t("espPurposes.i_ll_pick_hardware"), hint: t("espPurposes.open_catalog"), detail: t("espPurposes.browse_components_build_your_own"), models: [] },
];

/** Usage d'un modèle enregistré (anciens appareils : purposeId = modèle). */
export function usageOfPurpose(purposeId: string): string {
  if (!purposeId) return "";
  if (purposeId === "custom") return "custom";
  return ESP_USAGES.find((u) => u.models.includes(purposeId))?.id ?? "";
}

/** Modèles proposés pour un usage. */
export function modelsForUsage(usageId: string): EspPurpose[] {
  const usage = ESP_USAGES.find((u) => u.id === usageId);
  return (usage?.models ?? []).map((id) => ESP_PURPOSES.find((p) => p.id === id)).filter(Boolean) as EspPurpose[];
}

/** Modèle déjà choisi quand l'usage n'en a qu'un ; sinon rien (l'utilisateur choisit). */
export function defaultModelFor(usageId: string): string {
  const models = modelsForUsage(usageId);
  return models.length === 1 ? models[0].id : "";
}

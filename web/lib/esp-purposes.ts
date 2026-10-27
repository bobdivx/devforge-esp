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
    hint: "BME280 / AHT20",
    detail: t("espPurposes.indoor_climate_over_i_c"),
    profile: "multi_sensor",
    componentIds: ["wifi", "mqtt", "bme280", "i2c_bus"],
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
    hint: t("espPurposes.gpio_actuator"),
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
    hint: "Heartbeat MQTT",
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

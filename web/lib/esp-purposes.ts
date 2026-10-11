import type { DeviceProfile } from "./esp-wiring";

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
    title: "Présence et trajectoires",
    hint: "HLK-LD2450",
    detail: "Jusqu’à 3 personnes, position X/Y dans la pièce. Vue live dans Appareils.",
    profile: "radar2450",
    componentIds: ["wifi", "mqtt", "hlk_ld2450", "uart_bus"],
  },
  {
    id: "radar",
    title: "Radar mouvements",
    hint: "HLK-LD2451",
    detail: "Carte des cibles mobiles : distance, angle, vitesse. Vue live dans Appareils.",
    profile: "radar",
    componentIds: ["wifi", "mqtt", "hlk_ld2451", "uart_bus"],
  },
  {
    id: "temperature",
    title: "Mesurer la température",
    hint: "Sonde DS18B20",
    detail: "Frigo, pièce, cuve… Une sonde OneWire Dallas.",
    profile: "temperature",
    componentIds: ["wifi", "mqtt", "ds18b20", "onewire_bus"],
  },
  {
    id: "climate",
    title: "Température et humidité",
    hint: "BME280 / AHT20",
    detail: "Ambiance intérieure via bus I²C.",
    profile: "multi_sensor",
    componentIds: ["wifi", "mqtt", "bme280", "i2c_bus"],
  },
  {
    id: "air",
    title: "Qualité de l’air",
    hint: "CO₂ SCD40",
    detail: "Surveillance CO₂, température et humidité.",
    profile: "multi_sensor",
    componentIds: ["wifi", "mqtt", "scd40", "i2c_bus"],
  },
  {
    id: "actuator",
    title: "Commander un relais",
    hint: "Actionneur GPIO",
    detail: "Allumer / couper une charge via un module relais.",
    profile: "actuator",
    componentIds: ["wifi", "mqtt", "relay"],
  },
  {
    id: "generic",
    title: "Nœud générique",
    hint: "Heartbeat MQTT",
    detail: "Carte connectée sans capteur — ping, OTA, télémétrie de base.",
    profile: "generic",
    componentIds: ["wifi", "mqtt"],
  },
  {
    id: "custom",
    title: "Je choisis le matériel",
    hint: "Catalogue libre",
    detail: "Parcourir les composants et composer votre nœud.",
    profile: "custom",
    componentIds: ["wifi", "mqtt"],
  },
];

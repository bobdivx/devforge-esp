/**
 * Catalogue enrichi des composants ESP compatibles
 * Avec détection de conflits de broches et suggestions automatiques
 */

export interface PinRequirement {
  type: "digital" | "analog" | "i2c" | "spi" | "uart" | "pwm" | "1-wire";
  count: number;
  specific?: number[]; // Broches spécifiques requises (ex. I2C SDA=21, SCL=22)
  avoid?: number[]; // Broches à éviter (strapping, input-only, etc.)
}

export interface ComponentTemplate {
  id: string;
  name: string;
  category: "sensor" | "actuator" | "display" | "communication" | "power";
  description: string;
  icon: string; // emoji
  pins: PinRequirement;
  protocol?: "i2c" | "spi" | "uart" | "1-wire" | "analog" | "digital";
  voltage: "3.3V" | "5V" | "both";
  currentMa: number;
  datasheet?: string;
  
  // Fonctionnalités offertes
  capabilities: string[];
  
  // Boards compatibles
  boards: ("esp32" | "esp8266" | "esp32-s2" | "esp32-s3" | "esp32-c3")[];
  
  // Code template ESPHome/Arduino
  yamlTemplate?: string;
  arduinoLibrary?: string;
}

export const COMPONENTS_CATALOG: ComponentTemplate[] = [
  // === CAPTEURS DE TEMPÉRATURE ===
  {
    id: "dht22",
    name: "DHT22",
    category: "sensor",
    description: "Capteur de température et humidité précis (-40 à 80°C)",
    icon: "🌡️",
    pins: { type: "digital", count: 1 },
    protocol: "digital",
    voltage: "3.3V",
    currentMa: 2.5,
    capabilities: ["temperature", "humidity"],
    boards: ["esp32", "esp8266", "esp32-s2", "esp32-s3", "esp32-c3"],
    yamlTemplate: `
sensor:
  - platform: dht
    pin: GPIO{{pin}}
    model: DHT22
    temperature:
      name: "Température"
    humidity:
      name: "Humidité"
    update_interval: 60s
`,
    arduinoLibrary: "DHT sensor library",
  },
  
  {
    id: "ds18b20",
    name: "DS18B20",
    category: "sensor",
    description: "Sonde de température étanche 1-Wire (-55 à 125°C)",
    icon: "🌡️",
    pins: { type: "1-wire", count: 1 },
    protocol: "1-wire",
    voltage: "3.3V",
    currentMa: 1.5,
    capabilities: ["temperature", "waterproof"],
    boards: ["esp32", "esp8266", "esp32-s2", "esp32-s3", "esp32-c3"],
    yamlTemplate: `
dallas:
  - pin: GPIO{{pin}}

sensor:
  - platform: dallas
    address: 0x{{address}}
    name: "Température Eau"
`,
    arduinoLibrary: "OneWire, DallasTemperature",
  },
  
  {
    id: "bme280",
    name: "BME280",
    category: "sensor",
    description: "Capteur environnemental I2C : température, humidité, pression",
    icon: "🌦️",
    pins: { type: "i2c", count: 2, specific: [21, 22] }, // SDA=21, SCL=22 sur ESP32
    protocol: "i2c",
    voltage: "3.3V",
    currentMa: 3.6,
    capabilities: ["temperature", "humidity", "pressure", "altitude"],
    boards: ["esp32", "esp32-s2", "esp32-s3", "esp32-c3"],
    yamlTemplate: `
i2c:
  sda: 21
  scl: 22
  scan: true

sensor:
  - platform: bme280
    temperature:
      name: "Température"
    pressure:
      name: "Pression"
    humidity:
      name: "Humidité"
    address: 0x76
    update_interval: 60s
`,
    arduinoLibrary: "Adafruit BME280",
  },
  
  {
    id: "scd40",
    name: "SCD40",
    category: "sensor",
    description: "Capteur CO2, température et humidité I2C (Sensirion)",
    icon: "💨",
    pins: { type: "i2c", count: 2, specific: [21, 22] },
    protocol: "i2c",
    voltage: "3.3V",
    currentMa: 18,
    capabilities: ["co2", "temperature", "humidity", "air_quality"],
    boards: ["esp32", "esp32-s2", "esp32-s3", "esp32-c3"],
    yamlTemplate: `
i2c:
  sda: 21
  scl: 22

sensor:
  - platform: scd4x
    co2:
      name: "CO2"
    temperature:
      name: "Température"
    humidity:
      name: "Humidité"
    update_interval: 60s
`,
    arduinoLibrary: "Sensirion I2C SCD4x",
  },
  
  // === CAPTEURS DE MOUVEMENT / PRÉSENCE ===
  {
    id: "hlk-ld2451",
    name: "HI-LINK LD2451",
    category: "sensor",
    description: "Radar 24 GHz véhicules : distance, angle et vitesse (jusqu’à 5 cibles mobiles), UART 115200 bauds",
    icon: "📡",
    pins: { type: "uart", count: 2, specific: [16, 17] }, // RX=GPIO16, TX=GPIO17
    protocol: "uart",
    voltage: "5V",
    currentMa: 200,
    capabilities: ["presence", "distance", "tracking", "multi_target", "speed", "angle"],
    boards: ["esp32", "esp32-s2", "esp32-s3", "esp32-c3"],
    yamlTemplate: `
# Pas de composant natif ESPHome : composant externe DevForge (components/ld2451 du dépôt).
# Débit vérifié : 115200 (certains modules : 256000).
external_components:
  - source: github://bobdivx/devforge-esp@main
    components: [ld2451]

uart:
  id: uart_ld2451
  tx_pin: GPIO17
  rx_pin: GPIO16
  baud_rate: 115200

ld2451:
  id: radar
  uart_id: uart_ld2451

binary_sensor:
  - platform: ld2451
    has_target:
      name: "Radar - Présence"

sensor:
  - platform: ld2451
    target_count:
      name: "Radar - Cibles"
    target_1:
      distance:
        name: "Radar - Distance"
      speed:
        name: "Radar - Vitesse"
`,
    arduinoLibrary: "LD2451 (inclus dans firmware DevForge)",
    datasheet: "https://drive.google.com/file/d/1CYgZTaL4ab7rtGJjfAFKnTUZW3EpU28J",
  },
  
  {
    id: "hlk-ld2450",
    name: "HI-LINK LD2450",
    category: "sensor",
    description: "Radar de présence 24GHz multi-cibles avec tracking 3D (ancienne version)",
    icon: "📡",
    pins: { type: "uart", count: 2 },
    protocol: "uart",
    voltage: "5V",
    currentMa: 200,
    capabilities: ["presence", "distance", "tracking", "multi_target"],
    boards: ["esp32", "esp32-s2", "esp32-s3", "esp32-c3"],
    yamlTemplate: `
uart:
  tx_pin: GPIO17
  rx_pin: GPIO16
  baud_rate: 256000

ld2450:

sensor:
  - platform: ld2450
    target_count:
      name: "Cibles détectées"
`,
    arduinoLibrary: "Custom UART parser",
  },
  
  {
    id: "pir-hc-sr501",
    name: "PIR HC-SR501",
    category: "sensor",
    description: "Détecteur de mouvement infrarouge passif",
    icon: "👁️",
    pins: { type: "digital", count: 1 },
    protocol: "digital",
    voltage: "5V",
    currentMa: 65,
    capabilities: ["motion", "presence"],
    boards: ["esp32", "esp8266", "esp32-s2", "esp32-s3", "esp32-c3"],
    yamlTemplate: `
binary_sensor:
  - platform: gpio
    pin: GPIO{{pin}}
    name: "Mouvement"
    device_class: motion
`,
    arduinoLibrary: "Built-in GPIO",
  },
  
  // === ACTIONNEURS ===
  {
    id: "relay-1ch",
    name: "Relais 1 canal",
    category: "actuator",
    description: "Relais 5V pour contrôle ON/OFF (lampe, pompe, etc.)",
    icon: "🔌",
    pins: { type: "digital", count: 1 },
    protocol: "digital",
    voltage: "5V",
    currentMa: 70,
    capabilities: ["switch", "high_voltage"],
    boards: ["esp32", "esp8266", "esp32-s2", "esp32-s3", "esp32-c3"],
    yamlTemplate: `
switch:
  - platform: gpio
    pin: GPIO{{pin}}
    name: "Relais 1"
    inverted: true
`,
    arduinoLibrary: "Built-in GPIO",
  },
  
  {
    id: "servo-sg90",
    name: "Servo SG90",
    category: "actuator",
    description: "Servo-moteur 180° pour actionnement mécanique",
    icon: "⚙️",
    pins: { type: "pwm", count: 1 },
    protocol: "pwm",
    voltage: "5V",
    currentMa: 500,
    capabilities: ["rotation", "positioning"],
    boards: ["esp32", "esp8266"],
    yamlTemplate: `
servo:
  - id: my_servo
    output: pwm_output

output:
  - platform: ledc
    id: pwm_output
    pin: GPIO{{pin}}
    frequency: 50 Hz
`,
    arduinoLibrary: "ESP32Servo",
  },
  
  {
    id: "led-ws2812",
    name: "LED WS2812B",
    category: "actuator",
    description: "LED RGB adressable (NeoPixel)",
    icon: "💡",
    pins: { type: "digital", count: 1 },
    protocol: "digital",
    voltage: "5V",
    currentMa: 60,
    capabilities: ["light", "rgb", "animation"],
    boards: ["esp32", "esp8266", "esp32-s2", "esp32-s3", "esp32-c3"],
    yamlTemplate: `
light:
  - platform: neopixelbus
    type: GRB
    pin: GPIO{{pin}}
    num_leds: 8
    name: "LED Strip"
`,
    arduinoLibrary: "Adafruit NeoPixel",
  },
  
  // === AFFICHAGES ===
  {
    id: "oled-ssd1306",
    name: "Écran OLED SSD1306",
    category: "display",
    description: "Afficheur OLED I2C 128x64 monochrome",
    icon: "📺",
    pins: { type: "i2c", count: 2, specific: [21, 22] },
    protocol: "i2c",
    voltage: "3.3V",
    currentMa: 20,
    capabilities: ["display", "text", "graphics"],
    boards: ["esp32", "esp8266", "esp32-s2", "esp32-s3", "esp32-c3"],
    yamlTemplate: `
i2c:
  sda: 21
  scl: 22

display:
  - platform: ssd1306_i2c
    model: "SSD1306 128x64"
    address: 0x3C
    lambda: |-
      it.print(0, 0, id(font), "Hello!");
`,
    arduinoLibrary: "Adafruit SSD1306",
  },
  
  // === COMMUNICATION ===
  {
    id: "rfid-rc522",
    name: "RFID RC522",
    category: "communication",
    description: "Lecteur RFID/NFC 13.56MHz",
    icon: "💳",
    pins: { type: "spi", count: 4 },
    protocol: "spi",
    voltage: "3.3V",
    currentMa: 50,
    capabilities: ["rfid", "nfc", "card_reader"],
    boards: ["esp32", "esp8266"],
    yamlTemplate: `
spi:
  clk_pin: GPIO18
  miso_pin: GPIO19
  mosi_pin: GPIO23

rc522_spi:
  cs_pin: GPIO{{pin}}

binary_sensor:
  - platform: rc522
    name: "Carte RFID"
`,
    arduinoLibrary: "MFRC522",
  },
  
  // === BALANCE / POIDS ===
  {
    id: "hx711",
    name: "HX711 Load Cell",
    category: "sensor",
    description: "Capteur de poids / balance avec cellule de charge",
    icon: "⚖️",
    pins: { type: "digital", count: 2 }, // DT + SCK
    protocol: "digital",
    voltage: "3.3V",
    currentMa: 1.5,
    capabilities: ["weight", "force"],
    boards: ["esp32", "esp8266", "esp32-s2", "esp32-s3", "esp32-c3"],
    yamlTemplate: `
sensor:
  - platform: hx711
    name: "Poids"
    dout_pin: GPIO{{pin1}}
    clk_pin: GPIO{{pin2}}
    gain: 128
    update_interval: 10s
`,
    arduinoLibrary: "HX711",
  },
];

/**
 * Fonctionnalités disponibles avec les composants associés
 */
export const CAPABILITIES_MAP: Record<string, string[]> = {
  "mesurer_temperature": ["dht22", "ds18b20", "bme280", "scd40"],
  "mesurer_humidite": ["dht22", "bme280", "scd40"],
  "mesurer_co2": ["scd40"],
  "detecter_presence": ["hlk-ld2451", "hlk-ld2450", "pir-hc-sr501"],
  "detecter_mouvement": ["pir-hc-sr501", "hlk-ld2451"],
  "tracker_position": ["hlk-ld2451"],
  "piloter_relais": ["relay-1ch"],
  "controler_lumiere": ["relay-1ch", "led-ws2812"],
  "afficher_info": ["oled-ssd1306"],
  "lire_carte_rfid": ["rfid-rc522"],
  "peser": ["hx711"],
  "positionner_servo": ["servo-sg90"],
};

/**
 * Brochages par défaut ESP32
 */
export const ESP32_DEFAULT_PINS = {
  i2c: { sda: 21, scl: 22 },
  spi: { clk: 18, miso: 19, mosi: 23, cs: 5 },
  uart: { tx: 17, rx: 16 },
  available_digital: [4, 5, 12, 13, 14, 15, 25, 26, 27, 32, 33],
  avoid: [0, 1, 2, 3, 6, 7, 8, 9, 10, 11], // Boot, flash, strapping
  input_only: [34, 35, 36, 39], // ADC uniquement
};

/**
 * Brochages par défaut ESP8266
 */
export const ESP8266_DEFAULT_PINS = {
  i2c: { sda: 4, scl: 5 },
  spi: { clk: 14, miso: 12, mosi: 13, cs: 15 },
  uart: { tx: 1, rx: 3 },
  available_digital: [4, 5, 12, 13, 14, 16],
  avoid: [0, 2, 15], // Boot mode pins
  input_only: [17], // A0
};

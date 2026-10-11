// Généré par scripts/build-shared.mjs depuis web/lib/esp-components.ts — ne pas modifier à la main.
export const COMPONENT_CATEGORIES = [
    { id: "temperature", title: "Température", hint: "Sondes thermiques" },
    { id: "environment", title: "Environnement", hint: "Humidité, pression, lumière" },
    { id: "air", title: "Air / gaz", hint: "CO₂, particules, VOC" },
    { id: "binary", title: "Tout-ou-rien", hint: "Boutons, PIR, contact" },
    { id: "actuator", title: "Actionneurs", hint: "Relais, LED, servo" },
    { id: "display", title: "Afficheurs", hint: "OLED, e-paper, LED" },
    { id: "bus", title: "Bus", hint: "I²C, OneWire, UART" },
    { id: "network", title: "Réseau", hint: "Wi‑Fi, MQTT, Ethernet" },
    { id: "misc", title: "Autres", hint: "Horloge, énergie…" },
];
export const ESP_COMPONENTS = [
    {
        id: "ds18b20",
        name: "DS18B20",
        category: "temperature",
        summary: "Sonde numérique OneWire, idéale pour frigos et ambiance.",
        buses: ["onewire"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VDD → 3V3" },
            { role: "gnd", label: "GND" },
            { role: "data", label: "DQ → DATA", gpioEsp32: 4, gpioEsp8266: 4 },
        ],
        notes: ["Résistance pull-up 4,7 kΩ entre 3V3 et DATA.", "Plusieurs sondes sur le même bus possibles."],
        profileHint: "temperature",
        docsUrl: "https://esphome.io/components/sensor/dallas.html",
        popular: true,
    },
    {
        id: "dht22",
        name: "DHT22 / AM2302",
        category: "environment",
        summary: "Température et humidité sur une seule broche DATA.",
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VCC → 3V3" },
            { role: "gnd", label: "GND" },
            { role: "data", label: "DATA", gpioEsp32: 4, gpioEsp8266: 4 },
        ],
        notes: ["Pull-up souvent intégrée ; sinon 4,7–10 kΩ.", "Câble court recommandé."],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/sensor/dht.html",
        popular: true,
    },
    {
        id: "bme280",
        name: "BME280",
        category: "environment",
        summary: "Température, humidité et pression via I²C.",
        buses: ["i2c"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VCC → 3V3" },
            { role: "gnd", label: "GND" },
            { role: "sda", label: "SDA", gpioEsp32: 21, gpioEsp8266: 4 },
            { role: "scl", label: "SCL", gpioEsp32: 22, gpioEsp8266: 5 },
        ],
        notes: ["Adresse I²C 0x76 ou 0x77.", "Pull-ups I²C 4,7 kΩ si le module n’en a pas."],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/sensor/bme280.html",
        popular: true,
    },
    {
        id: "aht20",
        name: "AHT20",
        category: "environment",
        summary: "Capteur temp/humidité I²C compact et précis.",
        buses: ["i2c"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VCC → 3V3" },
            { role: "gnd", label: "GND" },
            { role: "sda", label: "SDA", gpioEsp32: 21, gpioEsp8266: 4 },
            { role: "scl", label: "SCL", gpioEsp32: 22, gpioEsp8266: 5 },
        ],
        notes: ["Souvent en breakout Grove / Qwiic."],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/sensor/aht10.html",
        popular: true,
    },
    {
        id: "sht3x",
        name: "SHT3x / SHT4x",
        category: "environment",
        summary: "Mesures RH/T haute qualité en I²C.",
        buses: ["i2c"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VDD → 3V3" },
            { role: "gnd", label: "GND" },
            { role: "sda", label: "SDA", gpioEsp32: 21, gpioEsp8266: 4 },
            { role: "scl", label: "SCL", gpioEsp32: 22, gpioEsp8266: 5 },
        ],
        notes: [],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/sensor/sht3xd.html",
    },
    {
        id: "bmp280",
        name: "BMP280",
        category: "environment",
        summary: "Pression et température (sans humidité).",
        buses: ["i2c"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VCC → 3V3" },
            { role: "gnd", label: "GND" },
            { role: "sda", label: "SDA", gpioEsp32: 21, gpioEsp8266: 4 },
            { role: "scl", label: "SCL", gpioEsp32: 22, gpioEsp8266: 5 },
        ],
        notes: [],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/sensor/bmp280.html",
    },
    {
        id: "bh1750",
        name: "BH1750",
        category: "environment",
        summary: "Luxmètre I²C pour luminosité ambiante.",
        buses: ["i2c"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VCC → 3V3" },
            { role: "gnd", label: "GND" },
            { role: "sda", label: "SDA", gpioEsp32: 21, gpioEsp8266: 4 },
            { role: "scl", label: "SCL", gpioEsp32: 22, gpioEsp8266: 5 },
        ],
        notes: [],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/sensor/bh1750.html",
    },
    {
        id: "scd40",
        name: "SCD40 / SCD41",
        category: "air",
        summary: "CO₂ + température + humidité (I²C).",
        buses: ["i2c"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VDD → 3V3" },
            { role: "gnd", label: "GND" },
            { role: "sda", label: "SDA", gpioEsp32: 21, gpioEsp8266: 4 },
            { role: "scl", label: "SCL", gpioEsp32: 22, gpioEsp8266: 5 },
        ],
        notes: ["Alimentation stable recommandée.", "Temps de chauffe avant mesures fiables."],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/sensor/scd4x.html",
        popular: true,
    },
    {
        id: "hlk_ld2450",
        name: "HLK-LD2450",
        category: "binary",
        summary: "Radar 24 GHz personnes : jusqu’à 3 cibles, position X/Y, vitesse et angle.",
        buses: ["uart"],
        boards: "ESP32",
        wires: [
            { role: "vcc", label: "5V → VIN ESP (>200 mA)" },
            { role: "gnd", label: "GND" },
            { role: "tx", label: "TX radar → RX ESP", gpioEsp32: 16 },
            { role: "rx", label: "RX radar → TX ESP", gpioEsp32: 17 },
        ],
        notes: [
            "Alimentation 5 V, UART 3,3 V. Croiser TX/RX.",
            "Baud 256000. Firmware module V2.02.23090617 ou plus récent.",
            "Portée environ 6 m, angle ±60°. Jusqu’à 3 cibles mobiles.",
            "Faible sur les corps immobiles : la carte ne dessine que ce qui bouge.",
        ],
        profileHint: "custom",
        docsUrl: "https://esphome.io/components/sensor/ld2450/",
        popular: true,
    },
    {
        id: "hlk_ld2451",
        name: "HLK-LD2451",
        category: "binary",
        summary: "Radar 24 GHz véhicules : distance, angle et vitesse (jusqu’à 5 cibles mobiles).",
        buses: ["uart"],
        boards: "ESP32",
        wires: [
            { role: "vcc", label: "5V → VIN ESP (>200 mA)" },
            { role: "gnd", label: "GND" },
            { role: "tx", label: "TX radar → RX ESP", gpioEsp32: 16 },
            { role: "rx", label: "RX radar → TX ESP", gpioEsp32: 17 },
        ],
        notes: [
            "Alimentation 5 V, UART 3,3 V. Croiser TX/RX.",
            "Ne voit que les cibles en mouvement (pas les murs).",
            "Faisceau étroit ±15°, portée jusqu’à 100 m. UART 115200 bauds (vérifié) ; 256000 sur certains modules.",
            "La vue Appareils dessine X/Y à partir de l’angle et de la distance.",
        ],
        profileHint: "custom",
        docsUrl: "https://www.hlktech.com/en/Goods-245.html",
        popular: true,
    },
    {
        id: "mhz19",
        name: "MH-Z19",
        category: "air",
        summary: "Capteur CO₂ UART (TX/RX).",
        buses: ["uart"],
        boards: "both",
        wires: [
            { role: "vcc", label: "Vin → 5V (VIN)" },
            { role: "gnd", label: "GND" },
            { role: "tx", label: "TX module → RX ESP", gpioEsp32: 16, gpioEsp8266: 13 },
            { role: "rx", label: "RX module → TX ESP", gpioEsp32: 17, gpioEsp8266: 15 },
        ],
        notes: ["Souvent en 5 V sur VIN.", "Croiser TX/RX."],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/sensor/mhz19.html",
    },
    {
        id: "pms5003",
        name: "PMS5003",
        category: "air",
        summary: "Particules PM1 / PM2.5 / PM10 en UART.",
        buses: ["uart"],
        boards: "ESP32",
        wires: [
            { role: "vcc", label: "VCC → 5V (VIN)" },
            { role: "gnd", label: "GND" },
            { role: "tx", label: "TX module → RX ESP", gpioEsp32: 16 },
            { role: "rx", label: "RX module → TX ESP", gpioEsp32: 17 },
        ],
        notes: ["Courant non négligeable au démarrage."],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/sensor/pmsx003.html",
    },
    {
        id: "gpio_button",
        name: "Bouton GPIO",
        category: "binary",
        summary: "Entrée tout-ou-rien avec pull-up interne.",
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "gnd", label: "Une borne → GND" },
            { role: "signal", label: "Autre borne → GPIO", gpioEsp32: 0, gpioEsp8266: 0 },
        ],
        notes: ["Activer pull-up logiciel.", "Éviter les broches de boot critiques."],
        profileHint: "generic",
        docsUrl: "https://esphome.io/components/binary_sensor/gpio.html",
        popular: true,
    },
    {
        id: "pir",
        name: "PIR (HC-SR501)",
        category: "binary",
        summary: "Détection de mouvement infra-rouge.",
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VCC → 5V ou 3V3" },
            { role: "gnd", label: "GND" },
            { role: "signal", label: "OUT → GPIO", gpioEsp32: 27, gpioEsp8266: 12 },
        ],
        notes: ["Vérifier la tension du module (3V3 vs 5V)."],
        profileHint: "generic",
        docsUrl: "https://esphome.io/components/binary_sensor/gpio.html",
        popular: true,
    },
    {
        id: "reed",
        name: "Contact magnétique",
        category: "binary",
        summary: "Porte / fenêtre via contact reed.",
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "gnd", label: "Commun → GND" },
            { role: "signal", label: "Signal → GPIO", gpioEsp32: 32, gpioEsp8266: 14 },
        ],
        notes: ["Pull-up interne suffisante en général."],
        profileHint: "generic",
        docsUrl: "https://esphome.io/components/binary_sensor/gpio.html",
    },
    {
        id: "relay",
        name: "Module relais",
        category: "actuator",
        summary: "Commande d’une charge via GPIO (actif bas souvent).",
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VCC module" },
            { role: "gnd", label: "GND commun" },
            { role: "signal", label: "IN → GPIO", gpioEsp32: 26, gpioEsp8266: 12 },
        ],
        notes: ["Ne pas alimenter de forte charge depuis le 3V3 ESP.", "Optocoupleur recommandé."],
        profileHint: "actuator",
        docsUrl: "https://esphome.io/components/switch/gpio.html",
        popular: true,
    },
    {
        id: "led_gpio",
        name: "LED / sortie GPIO",
        category: "actuator",
        summary: "Indicateur ou petite charge via résistance série.",
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "signal", label: "Anode (+rés.) → GPIO", gpioEsp32: 2, gpioEsp8266: 2 },
            { role: "gnd", label: "Cathode → GND" },
        ],
        notes: ["Résistance 220–1 kΩ selon LED."],
        profileHint: "actuator",
        docsUrl: "https://esphome.io/components/light/binary.html",
        popular: true,
    },
    {
        id: "ws2812",
        name: "Bande WS2812",
        category: "actuator",
        summary: "LED adressables (une broche DATA).",
        buses: ["gpio"],
        boards: "ESP32",
        wires: [
            { role: "vcc", label: "5V externe" },
            { role: "gnd", label: "GND commun ESP + alim" },
            { role: "data", label: "DIN → GPIO", gpioEsp32: 5 },
        ],
        notes: ["Alimentation séparée obligatoire au-delà de quelques LED.", "Niveau logique : parfois level-shifter 3V3→5V."],
        profileHint: "actuator",
        docsUrl: "https://esphome.io/components/light/esp32_rmt_led_strip.html",
        popular: true,
    },
    {
        id: "servo",
        name: "Servo SG90",
        category: "actuator",
        summary: "Servo PWM pour volets / bras mécaniques.",
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "vcc", label: "Rouge → 5V" },
            { role: "gnd", label: "Marron → GND" },
            { role: "pwm", label: "Orange → PWM", gpioEsp32: 18, gpioEsp8266: 14 },
        ],
        notes: ["Alim 5 V dédiée si possible."],
        profileHint: "actuator",
        docsUrl: "https://esphome.io/components/servo.html",
    },
    {
        id: "ssd1306",
        name: "OLED SSD1306",
        category: "display",
        summary: "Petit écran I²C 0,96\" pour statut local.",
        buses: ["i2c"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VCC → 3V3" },
            { role: "gnd", label: "GND" },
            { role: "sda", label: "SDA", gpioEsp32: 21, gpioEsp8266: 4 },
            { role: "scl", label: "SCL", gpioEsp32: 22, gpioEsp8266: 5 },
        ],
        notes: ["Adresse 0x3C fréquente."],
        profileHint: "custom",
        docsUrl: "https://esphome.io/components/display/ssd1306.html",
        popular: true,
    },
    {
        id: "i2c_bus",
        name: "Bus I²C",
        category: "bus",
        summary: "Déclare SDA/SCL pour plusieurs modules I²C.",
        buses: ["i2c"],
        boards: "both",
        wires: [
            { role: "sda", label: "SDA", gpioEsp32: 21, gpioEsp8266: 4 },
            { role: "scl", label: "SCL", gpioEsp32: 22, gpioEsp8266: 5 },
        ],
        notes: ["Un seul bus pour BME, OLED, AHT, etc."],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/i2c.html",
        popular: true,
    },
    {
        id: "onewire_bus",
        name: "Bus OneWire",
        category: "bus",
        summary: "Bus Dallas pour une ou plusieurs DS18B20.",
        buses: ["onewire"],
        boards: "both",
        wires: [{ role: "data", label: "DATA", gpioEsp32: 4, gpioEsp8266: 4 }],
        notes: ["Pull-up 4,7 kΩ."],
        profileHint: "temperature",
        docsUrl: "https://esphome.io/components/one_wire.html",
        popular: true,
    },
    {
        id: "uart_bus",
        name: "UART",
        category: "bus",
        summary: "Lien série pour MH-Z19, PMS, GPS…",
        buses: ["uart"],
        boards: "both",
        wires: [
            { role: "tx", label: "TX ESP", gpioEsp32: 17, gpioEsp8266: 15 },
            { role: "rx", label: "RX ESP", gpioEsp32: 16, gpioEsp8266: 13 },
        ],
        notes: ["Croiser avec TX/RX du module."],
        profileHint: "custom",
        docsUrl: "https://esphome.io/components/uart.html",
    },
    {
        id: "wifi",
        name: "Wi‑Fi",
        category: "network",
        summary: "Connexion station (SSID / mot de passe).",
        buses: ["gpio"],
        boards: "both",
        wires: [],
        notes: ["Portail captif DFESP si aucun SSID."],
        profileHint: "generic",
        docsUrl: "https://esphome.io/components/wifi.html",
        popular: true,
    },
    {
        id: "mqtt",
        name: "MQTT",
        category: "network",
        summary: "Télémétrie et commandes DevForgeESP.",
        buses: ["gpio"],
        boards: "both",
        wires: [],
        notes: ["ESP32 distant : WebSocket TLS ; ESP8266 : TCP 1883."],
        profileHint: "generic",
        docsUrl: "https://esphome.io/components/mqtt.html",
        popular: true,
    },
    {
        id: "hx711",
        name: "HX711",
        category: "misc",
        summary: "Amplificateur de cellule de charge (poids).",
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VCC → 3V3/5V" },
            { role: "gnd", label: "GND" },
            { role: "data", label: "DT", gpioEsp32: 32, gpioEsp8266: 12 },
            { role: "signal", label: "SCK", gpioEsp32: 33, gpioEsp8266: 14 },
        ],
        notes: ["Calibration indispensable."],
        profileHint: "custom",
        docsUrl: "https://esphome.io/components/sensor/hx711.html",
    },
    {
        id: "adc",
        name: "ADC / tension",
        category: "misc",
        summary: "Mesure analogique (batterie, TEMT6000…).",
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "signal", label: "ADC", gpioEsp32: 34, gpioEsp8266: 17 },
            { role: "gnd", label: "GND" },
        ],
        notes: ["Sur ESP32 préférer ADC1 ; attenuations selon tension."],
        profileHint: "custom",
        docsUrl: "https://esphome.io/components/sensor/adc.html",
        popular: true,
    },
];
export function categoryTitle(id) {
    return COMPONENT_CATEGORIES.find((c) => c.id === id)?.title ?? id;
}
export function componentById(id) {
    return ESP_COMPONENTS.find((c) => c.id === id);
}
export function componentsForBoard(board) {
    return ESP_COMPONENTS.filter((c) => c.boards === "both" || c.boards === board);
}
export function filterComponents(opts) {
    const q = (opts.query || "").trim().toLowerCase();
    return componentsForBoard(opts.board).filter((c) => {
        if (opts.category === "popular" && !c.popular)
            return false;
        if (opts.category && opts.category !== "all" && opts.category !== "popular" && c.category !== opts.category) {
            return false;
        }
        if (!q)
            return true;
        return (c.name.toLowerCase().includes(q) ||
            c.summary.toLowerCase().includes(q) ||
            c.id.includes(q) ||
            c.buses.some((b) => b.includes(q)));
    });
}
/** Déduit un profil device depuis la sélection. */
export function profileFromComponents(ids) {
    const items = ids.map(componentById).filter(Boolean);
    if (!items.length)
        return "generic";
    if (items.some((c) => c.id === "hlk_ld2450"))
        return "radar2450";
    if (items.some((c) => c.id === "hlk_ld2451"))
        return "radar";
    if (items.some((c) => c.profileHint === "actuator") && !items.some((c) => c.category === "temperature" || c.category === "environment" || c.category === "air")) {
        return "actuator";
    }
    const sensorCount = items.filter((c) => ["temperature", "environment", "air"].includes(c.category)).length;
    if (sensorCount >= 2)
        return "multi_sensor";
    if (items.some((c) => c.id === "ds18b20" || c.id === "onewire_bus"))
        return "temperature";
    if (sensorCount === 1)
        return "multi_sensor";
    if (items.some((c) => c.profileHint === "custom"))
        return "custom";
    return items[0]?.profileHint ?? "generic";
}
export function suggestedGpio(componentIds, board) {
    for (const id of componentIds) {
        const c = componentById(id);
        if (!c)
            continue;
        for (const wire of c.wires) {
            const gpio = board === "ESP8266" ? wire.gpioEsp8266 : wire.gpioEsp32;
            if (gpio != null && (wire.role === "data" || wire.role === "signal"))
                return gpio;
        }
    }
    return null;
}
export function needsDallasFromComponents(ids) {
    return ids.some((id) => id === "ds18b20" || id === "onewire_bus");
}
export function wiringTips(ids) {
    const tips = [];
    for (const id of ids) {
        const c = componentById(id);
        if (!c)
            continue;
        for (const note of c.notes) {
            if (!tips.includes(note))
                tips.push(note);
        }
    }
    return tips;
}
export const ESPHOME_COMPONENTS_INDEX = "https://esphome.io/components/";

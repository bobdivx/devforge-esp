// Généré par scripts/build-shared.mjs depuis web/lib/esp-components.ts — ne pas modifier à la main.
import { t } from "./i18n/index.mjs";
export const COMPONENT_CATEGORIES = [
    { id: "temperature", title: t("common.temperature"), hint: t("espComponents.thermal_probes") },
    { id: "environment", title: t("espComponents.environment"), hint: t("espComponents.humidity_pressure_light") },
    { id: "air", title: t("espComponents.air_gas"), hint: t("espComponents.co_particles_voc") },
    { id: "binary", title: t("espComponents.off"), hint: t("espComponents.buttons_pir_contact") },
    { id: "actuator", title: t("espComponents.actuators"), hint: t("espComponents.relays_leds_servo") },
    { id: "display", title: t("espComponents.displays"), hint: t("espComponents.oled_e_paper_led") },
    { id: "bus", title: "Bus", hint: "I²C, OneWire, UART" },
    { id: "network", title: t("common.network"), hint: "Wi‑Fi, MQTT, Ethernet" },
    { id: "misc", title: t("espComponents.other"), hint: t("espComponents.clock_energy") },
];
export const ESP_COMPONENTS = [
    {
        id: "ds18b20",
        name: "DS18B20",
        category: "temperature",
        summary: t("espComponents.digital_onewire_probe_ideal_fridges"),
        buses: ["onewire"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VDD → 3V3" },
            { role: "gnd", label: "GND" },
            { role: "data", label: "DQ → DATA", gpioEsp32: 4, gpioEsp8266: 4 },
        ],
        notes: [t("espComponents.4_7_k_pull_up"), t("espComponents.several_probes_can_share_same")],
        profileHint: "temperature",
        docsUrl: "https://esphome.io/components/sensor/dallas.html",
        popular: true,
    },
    {
        id: "dht22",
        name: "DHT22 / AM2302",
        category: "environment",
        summary: t("espComponents.temperature_humidity_single_data_pin"),
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VCC → 3V3" },
            { role: "gnd", label: "GND" },
            { role: "data", label: "DATA", gpioEsp32: 4, gpioEsp8266: 4 },
        ],
        notes: [t("espComponents.pull_up_often_built_otherwise"), t("espComponents.short_cable_recommended")],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/sensor/dht.html",
        popular: true,
    },
    {
        id: "bme280",
        name: "BME280",
        category: "environment",
        summary: t("espComponents.temperature_humidity_pressure_over_i"),
        buses: ["i2c"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VCC → 3V3" },
            { role: "gnd", label: "GND" },
            { role: "sda", label: "SDA", gpioEsp32: 21, gpioEsp8266: 4 },
            { role: "scl", label: "SCL", gpioEsp32: 22, gpioEsp8266: 5 },
        ],
        notes: [t("espComponents.i_c_address_0x76_0x77"), t("espComponents.4_7_k_i_c")],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/sensor/bme280.html",
        popular: true,
    },
    {
        id: "aht20",
        name: "AHT20",
        category: "environment",
        summary: t("espComponents.compact_accurate_i_c_temp"),
        buses: ["i2c"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VCC → 3V3" },
            { role: "gnd", label: "GND" },
            { role: "sda", label: "SDA", gpioEsp32: 21, gpioEsp8266: 4 },
            { role: "scl", label: "SCL", gpioEsp32: 22, gpioEsp8266: 5 },
        ],
        notes: [t("espComponents.often_sold_as_grove_qwiic")],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/sensor/aht10.html",
        popular: true,
    },
    {
        id: "sht3x",
        name: "SHT3x / SHT4x",
        category: "environment",
        summary: t("espComponents.high_quality_rh_t_readings"),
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
        summary: t("espComponents.pressure_temperature_no_humidity"),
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
        summary: t("espComponents.i_c_lux_meter_ambient"),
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
        summary: t("espComponents.co_temperature_humidity_i_c"),
        buses: ["i2c"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VDD → 3V3" },
            { role: "gnd", label: "GND" },
            { role: "sda", label: "SDA", gpioEsp32: 21, gpioEsp8266: 4 },
            { role: "scl", label: "SCL", gpioEsp32: 22, gpioEsp8266: 5 },
        ],
        notes: [t("espComponents.stable_power_supply_recommended"), t("espComponents.warm_up_time_before_readings_are_reliable")],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/sensor/scd4x.html",
        popular: true,
    },
    {
        id: "hlk_ld2450",
        name: "HLK-LD2450",
        category: "binary",
        summary: t("espComponents.24_ghz_people_radar_up"),
        buses: ["uart"],
        boards: "ESP32",
        wires: [
            { role: "vcc", label: t("espComponents.5v_esp_vin_200_ma") },
            { role: "gnd", label: "GND" },
            { role: "tx", label: t("espComponents.radar_tx_esp_rx"), gpioEsp32: 16 },
            { role: "rx", label: t("espComponents.radar_rx_esp_tx"), gpioEsp32: 17 },
        ],
        notes: [
            "Alimentation 5 V, UART 3,3 V. Croiser TX/RX.",
            t("espComponents.256000_baud_module_firmware_v2"),
            t("espComponents.range_about_6_m_60"),
            t("espComponents.weak_stationary_bodies_board_only"),
        ],
        profileHint: "custom",
        docsUrl: "https://esphome.io/components/sensor/ld2450/",
        popular: true,
    },
    {
        id: "hlk_ld2412",
        name: "HLK-LD2412",
        category: "binary",
        summary: t("espComponents.ld2412_summary"),
        buses: ["uart"],
        boards: "ESP32",
        wires: [
            { role: "vcc", label: t("espComponents.ld2412_power") },
            { role: "gnd", label: "GND" },
            { role: "tx", label: t("espComponents.radar_tx_esp_rx"), gpioEsp32: 16 },
            { role: "rx", label: t("espComponents.radar_rx_esp_tx"), gpioEsp32: 17 },
        ],
        notes: [
            t("espComponents.ld2412_note_wiring"),
            t("espComponents.ld2412_note_baud"),
            t("espComponents.ld2412_note_range"),
            t("espComponents.ld2412_note_view"),
        ],
        profileHint: "custom",
        docsUrl: "https://esphome.io/components/sensor/ld2412/",
        popular: true,
    },
    {
        id: "hlk_ld2451",
        name: "HLK-LD2451",
        category: "binary",
        summary: t("espComponents.24_ghz_vehicle_radar_distance"),
        buses: ["uart"],
        boards: "ESP32",
        wires: [
            { role: "vcc", label: t("espComponents.5v_esp_vin_200_ma") },
            { role: "gnd", label: "GND" },
            { role: "tx", label: t("espComponents.radar_tx_esp_rx"), gpioEsp32: 16 },
            { role: "rx", label: t("espComponents.radar_rx_esp_tx"), gpioEsp32: 17 },
        ],
        notes: [
            "Alimentation 5 V, UART 3,3 V. Croiser TX/RX.",
            t("espComponents.only_sees_moving_targets_not"),
            t("espComponents.narrow_15_beam_range_up"),
            t("espComponents.devices_view_draws_x_y"),
        ],
        profileHint: "custom",
        docsUrl: "https://www.hlktech.com/en/Goods-245.html",
        popular: true,
    },
    {
        id: "mhz19",
        name: "MH-Z19",
        category: "air",
        summary: t("espComponents.uart_co_sensor_tx_rx"),
        buses: ["uart"],
        boards: "both",
        wires: [
            { role: "vcc", label: "Vin → 5V (VIN)" },
            { role: "gnd", label: "GND" },
            { role: "tx", label: t("espComponents.module_tx_esp_rx"), gpioEsp32: 16, gpioEsp8266: 13 },
            { role: "rx", label: t("espComponents.module_rx_esp_tx"), gpioEsp32: 17, gpioEsp8266: 15 },
        ],
        notes: [t("espComponents.often_5_v_vin"), "Croiser TX/RX."],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/sensor/mhz19.html",
    },
    {
        id: "pms5003",
        name: "PMS5003",
        category: "air",
        summary: t("espComponents.pm1_pm2_5_pm10_particles"),
        buses: ["uart"],
        boards: "ESP32",
        wires: [
            { role: "vcc", label: "VCC → 5V (VIN)" },
            { role: "gnd", label: "GND" },
            { role: "tx", label: t("espComponents.module_tx_esp_rx"), gpioEsp32: 16 },
            { role: "rx", label: t("espComponents.module_rx_esp_tx"), gpioEsp32: 17 },
        ],
        notes: [t("espComponents.significant_current_draw_at_startup")],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/sensor/pmsx003.html",
    },
    {
        id: "gpio_button",
        name: t("espComponents.gpio_button"),
        category: "binary",
        summary: t("espComponents.off_input_internal_pull_up"),
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "gnd", label: t("espComponents.one_terminal_gnd") },
            { role: "signal", label: t("espComponents.other_terminal_gpio"), gpioEsp32: 0, gpioEsp8266: 0 },
        ],
        notes: [t("espComponents.enable_the_software_pull_up"), t("espComponents.avoid_critical_boot_pins")],
        profileHint: "generic",
        docsUrl: "https://esphome.io/components/binary_sensor/gpio.html",
        popular: true,
    },
    {
        id: "pir",
        name: "PIR (HC-SR501)",
        category: "binary",
        summary: t("espComponents.infrared_motion_detection"),
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "vcc", label: t("espComponents.vcc_5v_3v3") },
            { role: "gnd", label: "GND" },
            { role: "signal", label: "OUT → GPIO", gpioEsp32: 27, gpioEsp8266: 12 },
        ],
        notes: [t("espComponents.check_module_voltage_3v3_vs")],
        profileHint: "generic",
        docsUrl: "https://esphome.io/components/binary_sensor/gpio.html",
        popular: true,
    },
    {
        id: "reed",
        name: t("espComponents.magnetic_contact"),
        category: "binary",
        summary: t("espComponents.door_window_via_reed_contact"),
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "gnd", label: t("espComponents.common_gnd_2") },
            { role: "signal", label: "Signal → GPIO", gpioEsp32: 32, gpioEsp8266: 14 },
        ],
        notes: [t("espComponents.internal_pull_up_usually_enough")],
        profileHint: "generic",
        docsUrl: "https://esphome.io/components/binary_sensor/gpio.html",
    },
    {
        id: "relay",
        name: t("espComponents.relay_module"),
        category: "actuator",
        summary: t("espComponents.switches_load_via_gpio_often"),
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "vcc", label: t("espComponents.module_vcc") },
            { role: "gnd", label: t("espComponents.common_gnd") },
            { role: "signal", label: "IN → GPIO", gpioEsp32: 26, gpioEsp8266: 12 },
        ],
        notes: [t("espComponents.don_t_power_heavy_load"), t("espComponents.optocoupler_recommended")],
        profileHint: "actuator",
        docsUrl: "https://esphome.io/components/switch/gpio.html",
        popular: true,
    },
    {
        id: "led_gpio",
        name: t("espComponents.led_gpio_output"),
        category: "actuator",
        summary: t("espComponents.indicator_small_load_through_series"),
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "signal", label: t("espComponents.anode_res_gpio"), gpioEsp32: 2, gpioEsp8266: 2 },
            { role: "gnd", label: "Cathode → GND" },
        ],
        notes: [t("espComponents.220_1_k_resistor_depending")],
        profileHint: "actuator",
        docsUrl: "https://esphome.io/components/light/binary.html",
        popular: true,
    },
    {
        id: "ws2812",
        name: t("espComponents.ws2812_strip"),
        category: "actuator",
        summary: t("espComponents.addressable_leds_one_data_pin"),
        buses: ["gpio"],
        boards: "ESP32",
        wires: [
            { role: "vcc", label: t("espComponents.external_5v") },
            { role: "gnd", label: t("espComponents.common_gnd_esp_psu") },
            { role: "data", label: "DIN → GPIO", gpioEsp32: 5 },
        ],
        notes: [t("espComponents.separate_power_supply_required_beyond"), "Niveau logique : parfois level-shifter 3V3→5V."],
        profileHint: "actuator",
        docsUrl: "https://esphome.io/components/light/esp32_rmt_led_strip.html",
        popular: true,
    },
    {
        id: "servo",
        name: "Servo SG90",
        category: "actuator",
        summary: t("espComponents.pwm_servo_shutters_mechanical_arms"),
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "vcc", label: t("espComponents.red_5v") },
            { role: "gnd", label: t("espComponents.brown_gnd") },
            { role: "pwm", label: "Orange → PWM", gpioEsp32: 18, gpioEsp8266: 14 },
        ],
        notes: [t("espComponents.dedicated_5_v_supply_if")],
        profileHint: "actuator",
        docsUrl: "https://esphome.io/components/servo.html",
    },
    {
        id: "ssd1306",
        name: "OLED SSD1306",
        category: "display",
        summary: t("espComponents.small_0_96_i_c"),
        buses: ["i2c"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VCC → 3V3" },
            { role: "gnd", label: "GND" },
            { role: "sda", label: "SDA", gpioEsp32: 21, gpioEsp8266: 4 },
            { role: "scl", label: "SCL", gpioEsp32: 22, gpioEsp8266: 5 },
        ],
        notes: [t("espComponents.address_0x3c_common")],
        profileHint: "custom",
        docsUrl: "https://esphome.io/components/display/ssd1306.html",
        popular: true,
    },
    {
        id: "i2c_bus",
        name: t("espComponents.i_c_bus"),
        category: "bus",
        summary: t("espComponents.declares_sda_scl_several_i"),
        buses: ["i2c"],
        boards: "both",
        wires: [
            { role: "sda", label: "SDA", gpioEsp32: 21, gpioEsp8266: 4 },
            { role: "scl", label: "SCL", gpioEsp32: 22, gpioEsp8266: 5 },
        ],
        notes: [t("espComponents.single_bus_bme_oled_aht")],
        profileHint: "multi_sensor",
        docsUrl: "https://esphome.io/components/i2c.html",
        popular: true,
    },
    {
        id: "onewire_bus",
        name: t("espComponents.onewire_bus"),
        category: "bus",
        summary: t("espComponents.dallas_bus_one_more_ds18b20"),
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
        summary: t("espComponents.serial_link_mh_z19_pms"),
        buses: ["uart"],
        boards: "both",
        wires: [
            { role: "tx", label: "TX ESP", gpioEsp32: 17, gpioEsp8266: 15 },
            { role: "rx", label: "RX ESP", gpioEsp32: 16, gpioEsp8266: 13 },
        ],
        notes: [t("espComponents.cross_module_tx_rx")],
        profileHint: "custom",
        docsUrl: "https://esphome.io/components/uart.html",
    },
    {
        id: "wifi",
        name: "Wi‑Fi",
        category: "network",
        summary: t("espComponents.station_connection_ssid_password"),
        buses: ["gpio"],
        boards: "both",
        wires: [],
        notes: [t("espComponents.dfesp_captive_portal_if_no")],
        profileHint: "generic",
        docsUrl: "https://esphome.io/components/wifi.html",
        popular: true,
    },
    {
        id: "mqtt",
        name: "MQTT",
        category: "network",
        summary: t("espComponents.devforgeesp_telemetry_commands"),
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
        summary: t("espComponents.load_cell_amplifier_weight"),
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "vcc", label: "VCC → 3V3/5V" },
            { role: "gnd", label: "GND" },
            { role: "data", label: "DT", gpioEsp32: 32, gpioEsp8266: 12 },
            { role: "signal", label: "SCK", gpioEsp32: 33, gpioEsp8266: 14 },
        ],
        notes: [t("espComponents.calibration_required")],
        profileHint: "custom",
        docsUrl: "https://esphome.io/components/sensor/hx711.html",
    },
    {
        id: "adc",
        name: t("espComponents.adc_voltage"),
        category: "misc",
        summary: t("espComponents.analog_reading_battery_temt6000"),
        buses: ["gpio"],
        boards: "both",
        wires: [
            { role: "signal", label: "ADC", gpioEsp32: 34, gpioEsp8266: 17 },
            { role: "gnd", label: "GND" },
        ],
        notes: [t("espComponents.esp32_prefer_adc1_attenuation_depends")],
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

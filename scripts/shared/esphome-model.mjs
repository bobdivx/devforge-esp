// Généré par scripts/build-shared.mjs depuis web/lib/esphome-model.ts — ne pas modifier à la main.
/**
 * Modèle normalisé d'un appareil, dérivé de son YAML ESPHome (source unique de vérité).
 * Partagé navigateur / serveur (scripts/shared/esphome-model.mjs est généré depuis ce fichier).
 *
 * - Tags ESPHome opaques : !secret, !lambda, !include, !extend, !remove (et tout tag inconnu).
 * - Substitutions ${x} / $x appliquées aux valeurs.
 * - Broches : 4, "GPIO4", "D4" (ESP8266), "A0", { number: GPIO4, inverted: true, mode: ... },
 *   broches d'extenseur ({ pcf8574: hub, number: 3 }).
 */
import { parseDocument } from "yaml";
import { t } from "./i18n/index.mjs";
/** Domaines « liste de plateformes » d'ESPHome. */
export const ENTITY_DOMAINS = [
    "sensor", "binary_sensor", "switch", "light", "output", "fan", "cover", "climate", "number", "select", "button",
    "text_sensor", "text", "lock", "valve", "display", "media_player", "alarm_control_panel", "event", "datetime",
    "time", "touchscreen", "speaker", "microphone", "update", "remote_transmitter", "remote_receiver", "stepper",
    "servo", "font", "image", "canbus", "one_wire", "i2s_audio", "audio_dac", "water_heater",
];
/** Clés racine qui ne décrivent pas un périphérique. */
const CORE_KEYS = new Set([
    "esphome", "esp32", "esp8266", "rp2040", "bk72xx", "rtl87xx", "ln882x", "libretiny", "libretuya", "host",
    "wifi", "ethernet", "network", "api", "ota", "logger", "web_server", "captive_portal", "mdns", "substitutions",
    "packages", "external_components", "improv_serial", "esp32_improv", "safe_mode", "preferences", "globals",
    "script", "interval", "debug", "dashboard_import", "mqtt", "http_request", "psram", "sun", "color", "wireguard",
    "time_based", "bluetooth_proxy", "esp32_ble", "esp32_ble_tracker", "lvgl", "deep_sleep", "power_supply",
    "status_led", "uart", "i2c", "spi", "dallas", "one_wire", "i2s_audio", "font", "image", "animation", "graph",
    "qr_code", "json", "socket", "async_tcp", "web_server_base", "factory_reset",
]);
const PLATFORM_KEYS = ["esp32", "esp8266", "rp2040", "bk72xx", "rtl87xx", "ln882x", "libretiny", "host"];
/** D1 mini / NodeMCU : noms Dxx → GPIO. */
const ESP8266_D = { D0: 16, D1: 5, D2: 4, D3: 0, D4: 2, D5: 14, D6: 12, D7: 13, D8: 15, D9: 3, D10: 1, RX: 3, TX: 1 };
const EXPANDERS = ["pcf8574", "pcf8575", "mcp23xxx", "mcp23017", "mcp23008", "mcp23016", "mcp23s17", "mcp23s08", "sn74hc595", "sn74hc165", "pca9554", "pca6416a", "xl9535", "tca9555", "sx1509", "max6956", "ch422g", "pi4ioe5v6408", "aw9523"];
const PIN_OPTIONS = new Set(["number", "mode", "inverted", "allow_other_uses", "ignore_strapping_warning", "drive_strength", "ignore_pin_validation_error", "id", "pullup", "pulldown", "open_drain"]);
const PIN_KEY = /^(pin|pins|.*_pin|pin_[a-z0-9]+|sda|scl|clk|mosi|miso|data|clock|latch|sclk|cs|dc|busy|reset)$/;
/** Clés dont la valeur ne contient pas de broche (évite les faux positifs). */
const NON_PIN_CONTAINERS = new Set(["lambda", "on_press", "on_release", "on_click", "on_value", "on_state", "on_turn_on", "on_turn_off", "filters", "then", "on_boot", "on_shutdown", "on_loop", "on_multi_click", "effects", "on_message", "on_json_message"]);
function opaque(tag) {
    return (value) => ({ __tag: tag, value });
}
const TAGS = ["!secret", "!lambda", "!include", "!extend", "!remove", "!include_dir_named", "!include_dir_list", "!include_dir_merge_list", "!include_dir_merge_named", "!env_var", "!force"];
function customTags() {
    const tags = [];
    for (const tag of TAGS) {
        tags.push({ tag, resolve: (str) => opaque(tag)(str) });
        tags.push({ tag, collection: "map", resolve: (map) => opaque(tag)(map.toJSON?.() ?? map) });
        tags.push({ tag, collection: "seq", resolve: (seq) => opaque(tag)(seq.toJSON?.() ?? seq) });
    }
    return tags;
}
export function isOpaque(value) {
    return Boolean(value && typeof value === "object" && "__tag" in value);
}
function substitute(value, subs, depth = 0) {
    if (depth > 40)
        return value;
    if (typeof value === "string") {
        return value.replace(/\$\{([A-Za-z0-9_]+)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (m, a, b) => {
            const key = a || b;
            return key in subs ? subs[key] : m;
        });
    }
    if (Array.isArray(value))
        return value.map((v) => substitute(v, subs, depth + 1));
    if (value && typeof value === "object" && !isOpaque(value)) {
        const out = {};
        for (const [k, v] of Object.entries(value))
            out[k] = substitute(v, subs, depth + 1);
        return out;
    }
    return value;
}
function str(value) {
    if (value == null)
        return null;
    if (isOpaque(value))
        return null;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
        return String(value);
    return null;
}
/** Numéro GPIO à partir d'une valeur scalaire (null si non résolu). */
export function gpioNumber(raw, platform = "esp32") {
    if (typeof raw === "number" && Number.isInteger(raw))
        return raw;
    const text = str(raw)?.trim().toUpperCase();
    if (!text)
        return null;
    let m = text.match(/^GPIO_?(\d+)$/);
    if (m)
        return Number(m[1]);
    if (/^\d+$/.test(text))
        return Number(text);
    m = text.match(/^P(\d+)$/); // bk72xx / rtl : P8
    if (m)
        return Number(m[1]);
    if (platform === "esp8266" && text in ESP8266_D)
        return ESP8266_D[text];
    if (platform === "esp8266" && text === "A0")
        return 17;
    m = text.match(/^PA(\d+)$/);
    if (m)
        return Number(m[1]);
    return null;
}
/** Booléen ESPHome (true, yes, on, enable…). */
export function truthy(value) {
    if (value === true)
        return true;
    return typeof value === "string" && /^(true|yes|on|enable|enabled)$/i.test(value.trim());
}
function pinRef(key, value, platform) {
    if (value == null || isOpaque(value))
        return null;
    if (typeof value === "object" && !Array.isArray(value)) {
        const obj = value;
        const expander = EXPANDERS.find((e) => e in obj) || Object.keys(obj).find((k) => !PIN_OPTIONS.has(k) && typeof obj[k] === "string");
        if (!("number" in obj))
            return null;
        const raw = str(obj.number) ?? "";
        const mode = obj.mode == null ? undefined : typeof obj.mode === "string" ? obj.mode : Object.entries(obj.mode).filter(([, v]) => truthy(v)).map(([k]) => k).join("+") || undefined;
        return {
            key,
            gpio: expander ? null : gpioNumber(obj.number, platform),
            raw,
            inverted: truthy(obj.inverted) ? true : undefined,
            mode,
            expander: expander ? String(obj[expander]) : undefined,
        };
    }
    const raw = str(value);
    if (raw == null || raw === "")
        return null;
    const gpio = gpioNumber(value, platform);
    if (gpio == null && !/^(A\d+|ADC\d*|GPIO\w+|D\d+|P[A-Z]?\d+)$/i.test(raw))
        return null;
    return { key, gpio, raw };
}
/** Toutes les broches d'un bloc de configuration (récursif, hors automatisations). */
export function collectPins(config, platform, prefix = "", depth = 0) {
    const out = [];
    if (!config || typeof config !== "object" || isOpaque(config) || depth > 5)
        return out;
    if (Array.isArray(config)) {
        config.forEach((item, i) => out.push(...collectPins(item, platform, `${prefix}[${i}]`, depth + 1)));
        return out;
    }
    for (const [key, value] of Object.entries(config)) {
        if (NON_PIN_CONTAINERS.has(key) || key.startsWith("on_"))
            continue;
        const path = prefix ? `${prefix}.${key}` : key;
        if (PIN_KEY.test(key)) {
            if (Array.isArray(value)) {
                value.forEach((v, i) => {
                    const p = pinRef(`${path}[${i}]`, v, platform);
                    if (p)
                        out.push(p);
                });
                continue;
            }
            const p = pinRef(path, value, platform);
            if (p) {
                out.push(p);
                continue;
            }
        }
        if (value && typeof value === "object")
            out.push(...collectPins(value, platform, path, depth + 1));
    }
    return out;
}
function asList(value) {
    if (Array.isArray(value))
        return value.filter((v) => v && typeof v === "object" && !isOpaque(v));
    if (value && typeof value === "object" && !isOpaque(value))
        return [value];
    return [];
}
function variantOf(platform, board, declared) {
    if (declared)
        return declared.toUpperCase().replace(/-/g, "");
    if (platform === "esp8266")
        return "ESP8266";
    if (platform !== "esp32")
        return platform === "unknown" ? null : platform.toUpperCase();
    const b = (board || "").toLowerCase();
    for (const [re, v] of [[/s3/, "ESP32S3"], [/s2/, "ESP32S2"], [/c3/, "ESP32C3"], [/c6/, "ESP32C6"], [/h2/, "ESP32H2"], [/p4/, "ESP32P4"], [/c2/, "ESP32C2"]]) {
        if (re.test(b))
            return v;
    }
    return "ESP32";
}
function idOf(cfg) {
    const v = cfg.id;
    return typeof v === "string" ? v : isOpaque(v) ? null : v == null ? null : String(v);
}
/** Parse un YAML ESPHome et renvoie le modèle normalisé (jamais d'exception). */
export function parseEsphomeYaml(text) {
    const model = {
        name: null,
        friendlyName: null,
        platform: "unknown",
        board: null,
        variant: null,
        framework: null,
        buses: [],
        components: [],
        externalComponents: [],
        substitutions: {},
        rootKeys: [],
        errors: [],
        warnings: [],
    };
    let doc;
    try {
        doc = parseDocument(String(text ?? ""), { customTags: customTags(), uniqueKeys: false, merge: false, prettyErrors: false, logLevel: "error" });
    }
    catch (err) {
        model.errors.push(err instanceof Error ? err.message : String(err));
        return model;
    }
    for (const e of doc.errors)
        model.errors.push(e.message.split("\n")[0]);
    for (const w of doc.warnings)
        if (!/Unresolved tag/.test(w.message))
            model.warnings.push(w.message.split("\n")[0]);
    let root;
    try {
        root = (doc.toJS({ maxAliasCount: 1000 }) ?? {});
    }
    catch (err) {
        model.errors.push(err instanceof Error ? err.message : String(err));
        return model;
    }
    if (!root || typeof root !== "object" || Array.isArray(root)) {
        if (!model.errors.length)
            model.errors.push(t("esphomeModel.yaml_isn_t_configuration_dictionary"));
        return model;
    }
    const subs = {};
    if (root.substitutions && typeof root.substitutions === "object") {
        for (const [k, v] of Object.entries(root.substitutions)) {
            const s = str(v);
            if (s != null)
                subs[k] = s;
        }
    }
    for (let pass = 0; pass < 3; pass++)
        for (const k of Object.keys(subs))
            subs[k] = String(substitute(subs[k], subs));
    model.substitutions = subs;
    const cfg = substitute(root, subs);
    model.rootKeys = Object.keys(cfg);
    const core = (cfg.esphome || {});
    model.name = str(core.name);
    model.friendlyName = str(core.friendly_name);
    for (const p of PLATFORM_KEYS) {
        if (p in cfg) {
            model.platform = p;
            const block = (cfg[p] || {});
            model.board = str(block.board);
            const fw = block.framework;
            model.framework = fw && typeof fw === "object" ? str(fw.type) : null;
            model.variant = variantOf(p, model.board, str(block.variant));
            break;
        }
    }
    if (model.platform === "unknown" && core.platform) {
        // Ancienne forme : esphome: { platform: ESP8266, board: d1_mini }
        const p = String(core.platform).toLowerCase();
        if (PLATFORM_KEYS.includes(p)) {
            model.platform = p;
            model.board = str(core.board);
            model.variant = variantOf(p, model.board, null);
        }
    }
    if (model.platform === "unknown" && "libretuya" in cfg)
        model.platform = "libretiny";
    const platform = model.platform;
    // Composants externes
    for (const ext of asList(cfg.external_components)) {
        const src = ext.source;
        const s = typeof src === "string" ? src : src && typeof src === "object" ? str(src.url) || str(src.path) : null;
        if (s)
            model.externalComponents.push(s);
    }
    // Bus
    for (const u of asList(cfg.uart)) {
        const tx = pinRef("tx_pin", u.tx_pin, platform) || undefined;
        const rx = pinRef("rx_pin", u.rx_pin, platform) || undefined;
        const baud = Number(u.baud_rate);
        model.buses.push({ kind: "uart", id: idOf(u), tx, rx, baud: Number.isFinite(baud) ? baud : undefined, pins: [tx, rx].filter(Boolean) });
    }
    for (const i of asList(cfg.i2c)) {
        const sda = pinRef("sda", i.sda, platform) || undefined;
        const scl = pinRef("scl", i.scl, platform) || undefined;
        model.buses.push({ kind: "i2c", id: idOf(i), sda, scl, frequency: str(i.frequency) || undefined, pins: [sda, scl].filter(Boolean) });
    }
    for (const s of asList(cfg.spi)) {
        const clk = pinRef("clk_pin", s.clk_pin, platform) || undefined;
        const mosi = pinRef("mosi_pin", s.mosi_pin, platform) || undefined;
        const miso = pinRef("miso_pin", s.miso_pin, platform) || undefined;
        model.buses.push({ kind: "spi", id: idOf(s), clk, mosi, miso, pins: [clk, mosi, miso].filter(Boolean) });
    }
    for (const o of [...asList(cfg.one_wire), ...asList(cfg.dallas)]) {
        const pin = pinRef("pin", o.pin, platform) || undefined;
        model.buses.push({ kind: "one_wire", id: idOf(o), pin, pins: pin ? [pin] : [] });
    }
    for (const a of asList(cfg.i2s_audio)) {
        const pins = collectPins(a, platform);
        model.buses.push({ kind: "i2s", id: idOf(a), pins });
    }
    // Composants : domaines « liste » puis blocs racine non noyau
    const domains = new Set(ENTITY_DOMAINS);
    for (const [key, value] of Object.entries(cfg)) {
        if (CORE_KEYS.has(key) && !domains.has(key))
            continue;
        if (key === "one_wire" || key === "i2s_audio" || key === "font" || key === "image")
            continue;
        if (domains.has(key)) {
            asList(value).forEach((item, index) => {
                const platformName = str(item.platform) || key;
                model.components.push(component(key, platformName, item, index, platform));
            });
        }
        else if (value && typeof value === "object" && !isOpaque(value)) {
            asList(value).forEach((item, index) => model.components.push(component("component", key, item, index, platform)));
        }
        else if (value === null || value === undefined || value === "") {
            // Bloc racine vide (ex. « ld2450: ») : composant sans options.
            model.components.push(component("component", key, {}, 0, platform));
        }
    }
    // Bus des composants
    const byId = new Map(model.components.filter((c) => c.id).map((c) => [c.id, c]));
    const busById = (kind, id) => model.buses.find((b) => b.kind === kind && (id == null || b.id === id)) || null;
    for (const c of model.components) {
        for (const [k, v] of Object.entries(c.config)) {
            if (!k.endsWith("_id") || k === "id" || typeof v !== "string")
                continue;
            const kind = (k === "uart_id" ? "uart" : k === "i2c_id" ? "i2c" : k === "spi_id" ? "spi" : k === "one_wire_id" || k === "dallas_id" ? "one_wire" : k === "i2s_audio_id" ? "i2s" : null);
            if (kind)
                c.bus = { kind, id: v };
            else if (byId.has(v) && byId.get(v) !== c)
                c.parent = v;
        }
    }
    for (const c of model.components) {
        if (c.bus)
            continue;
        if (c.parent && byId.get(c.parent)?.bus) {
            c.bus = byId.get(c.parent).bus;
            continue;
        }
        if (c.address && /^0x[0-9a-f]+$/i.test(c.address) && busById("i2c", null))
            c.bus = { kind: "i2c", id: busById("i2c", null).id };
        else if (c.platform === "dallas_temp" || c.platform === "dallas")
            c.bus = { kind: "one_wire", id: busById("one_wire", null)?.id ?? null };
        else if (c.pins.some((p) => /(^|\.)cs_pin$/.test(p.key)) && busById("spi", null))
            c.bus = { kind: "spi", id: busById("spi", null).id };
    }
    return model;
}
function component(domain, platformName, item, index, platform) {
    // YAML lit 0x76 comme un entier : on le remet en hexadécimal.
    const address = typeof item.address === "number" ? `0x${item.address.toString(16).padStart(2, "0")}` : str(item.address);
    return {
        domain,
        platform: platformName,
        id: idOf(item),
        name: str(item.name),
        bus: null,
        address: address ?? undefined,
        parent: null,
        pins: collectPins(Object.fromEntries(Object.entries(item).filter(([k]) => k !== "platform")), platform),
        index,
        config: item,
    };
}
/** Bus requis connus (complété par data/esphome-components.json). */
export function applyBusRequirements(model, requires) {
    for (const c of model.components) {
        if (c.bus)
            continue;
        const kind = requires(c.platform, c.domain);
        if (!kind)
            continue;
        const bus = model.buses.find((b) => b.kind === kind);
        if (bus)
            c.bus = { kind, id: bus.id };
    }
    return model;
}
/** Toutes les broches GPIO utilisées (bus + composants), pour le moteur de broches et le schéma. */
export function usedGpios(model) {
    const used = new Map();
    const add = (gpio, who) => {
        if (gpio == null)
            return;
        used.set(gpio, [...(used.get(gpio) || []), who]);
    };
    for (const b of model.buses)
        for (const p of b.pins)
            add(p.gpio, `${b.kind}${b.id ? `:${b.id}` : ""}.${p.key}`);
    for (const c of model.components)
        for (const p of c.pins)
            add(p.gpio, `${c.domain}.${c.platform}${c.name ? ` (${c.name})` : ""}.${p.key}`);
    return used;
}
/** Résumé lisible (rapports, tests). */
export function summarize(model) {
    return {
        platform: model.platform,
        variant: model.variant,
        board: model.board,
        buses: model.buses.map((b) => b.kind),
        components: model.components.map((c) => `${c.domain}:${c.platform}`),
        pins: [...usedGpios(model).keys()].sort((a, b) => a - b),
    };
}

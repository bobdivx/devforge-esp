// Généré par scripts/build-shared.mjs depuis web/lib/device-naming.ts — ne pas modifier à la main.
import { t } from "./i18n/index.mjs";
/** Noms génériques hérités de l'ancien assistant (« Mon ESP ») : à renommer. */
const PLACEHOLDER_NAMES = ["mon esp", "my esp", "appareil", "device", "devforge-esp", "devforge-device", ""];
export function normName(name) {
    return String(name || "").trim().replace(/\s+/g, " ").toLowerCase();
}
export function isPlaceholderName(name) {
    return PLACEHOLDER_NAMES.includes(normName(name || ""));
}
/** Identifiant ESPHome (esphome.name) dérivé du nom : minuscules, tirets, ≤ 24 car. */
export function slugOf(name) {
    return String(name || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 24)
        .replace(/-+$/g, "");
}
const PERIPHERAL_BASE = [
    ["hlk_ld2450", () => "Radar LD2450"],
    ["ld2450", () => "Radar LD2450"],
    ["hlk_ld2451", () => "Radar LD2451"],
    ["ld2451", () => "Radar LD2451"],
    ["hlk_ld2412", () => "Radar LD2412"],
    ["ld2412", () => "Radar LD2412"],
    ["ld2410", () => "Radar LD2410"],
    ["ds18b20", () => t("deviceNaming.temp_probe")],
    ["bme280", () => t("deviceNaming.climate") + " BME280"],
    ["aht20", () => t("deviceNaming.climate") + " AHT20"],
    ["scd40", () => t("deviceNaming.co2") + " SCD40"],
    ["relay", () => t("deviceNaming.relay")],
    ["matelas365", () => "matelas365"],
];
/** Nom de base selon le périphérique principal (ou la fonction / profil), sinon la carte. */
export function baseNameFor(input) {
    const ids = (input.componentIds || []).map((c) => c.toLowerCase());
    for (const [key, label] of PERIPHERAL_BASE)
        if (ids.some((id) => id === key || id.startsWith(key + "/")))
            return label();
    const p = input.profile || "";
    if (p === "radar2450")
        return "Radar LD2450";
    if (p === "radar")
        return "Radar LD2451";
    if (p === "temperature")
        return t("deviceNaming.temp_probe");
    if (p === "actuator")
        return t("deviceNaming.relay");
    return input.board === "ESP8266" ? "ESP8266" : "ESP32";
}
/** « Radar LD2450 », puis « Radar LD2450 2 », « … 3 » : premier nom (et slug) libre. */
export function uniqueName(base, existing) {
    const names = new Set(existing.map((d) => normName(d.name)));
    const slugs = new Set(existing.map((d) => slugOf(String(d.deviceKey || "").replace(/^dfesp-/, ""))).concat(existing.map((d) => slugOf(d.name))));
    for (let n = 1; n < 1000; n++) {
        const candidate = n === 1 ? base : `${base} ${n}`;
        if (!names.has(normName(candidate)) && !slugs.has(slugOf(candidate)))
            return candidate;
    }
    return `${base} ${Date.now() % 10000}`;
}
/** Message d'erreur si le nom est vide ou déjà pris (null = valide). */
export function nameProblem(name, existing, selfId) {
    const clean = name.trim();
    if (!clean)
        return t("deviceNaming.required");
    if (!slugOf(clean))
        return t("deviceNaming.needs_letters");
    const others = existing.filter((d) => d.id !== selfId);
    if (others.some((d) => normName(d.name) === normName(clean)))
        return t("deviceNaming.taken", { p0: clean });
    if (others.some((d) => slugOf(d.name) === slugOf(clean) || slugOf(String(d.deviceKey || "").replace(/^dfesp-/, "")) === slugOf(clean)))
        return t("deviceNaming.taken", { p0: clean });
    return null;
}
/** Remplace (ou ajoute) esphome.friendly_name : le nom affiché dans Home Assistant. esphome.name ne bouge pas. */
export function setFriendlyName(yaml, name) {
    const text = String(yaml || "");
    const lines = text.split("\n");
    const start = lines.findIndex((l) => /^esphome:\s*(#.*)?$/.test(l));
    if (start < 0)
        return text;
    let end = start + 1;
    while (end < lines.length && (/^\s/.test(lines[end]) || lines[end].trim() === ""))
        end++;
    const value = JSON.stringify(name.trim());
    for (let i = start + 1; i < end; i++) {
        const m = lines[i].match(/^(\s+)friendly_name:/);
        if (m) {
            lines[i] = `${m[1]}friendly_name: ${value}`;
            return lines.join("\n");
        }
    }
    const nameLine = lines.slice(start + 1, end).findIndex((l) => /^\s+name:/.test(l));
    const at = nameLine >= 0 ? start + 2 + nameLine : start + 1;
    const indent = (lines[at - 1].match(/^(\s+)/) || ["", "  "])[1] || "  ";
    lines.splice(at, 0, `${indent}friendly_name: ${value}`);
    return lines.join("\n");
}
/** esphome.name actuel du YAML (identifiant réseau, ex. dfesp-monesp). */
export function esphomeNodeName(yaml) {
    const m = String(yaml || "").match(/^esphome:\s*\n(?:[ \t]+.*\n|\s*\n)*?[ \t]+name:\s*["']?([^"'\n#]+)/m);
    return m ? m[1].trim() : "";
}

// Généré par scripts/build-shared.mjs depuis web/lib/device-setup.ts — ne pas modifier à la main.
/**
 * Configuration du wizard enregistrée dans les métadonnées de l'appareil (devices.meta)
 * et restaurée à la réouverture (/appareils/flash?device=<id>).
 */
import { ESP_PURPOSES } from "./esp-purposes.mjs";
export const SETUP_VERSION = 1;
const BASE_COMPONENTS = ["wifi", "mqtt"];
function numberMap(value) {
    const out = {};
    if (!value || typeof value !== "object" || Array.isArray(value))
        return out;
    for (const [key, raw] of Object.entries(value)) {
        const n = Number(raw);
        if (Number.isFinite(n))
            out[key] = Math.round(n);
    }
    return out;
}
/**
 * Restaure exactement ce qui a été choisi au dernier passage dans le wizard.
 * Anciens appareils sans métadonnées : on ne déduit l'usage que si le profil désigne un seul usage
 * sans ambiguïté. Un profil « custom » (ou ambigu) ne présélectionne aucun composant.
 */
export function restoreSetup(device) {
    const meta = (device.meta || {});
    const profile = (device.profile || "generic");
    const storedIds = Array.isArray(meta.componentIds) ? meta.componentIds.filter((id) => typeof id === "string") : null;
    const storedPurpose = typeof meta.purposeId === "string" ? ESP_PURPOSES.find((p) => p.id === meta.purposeId) : undefined;
    if (storedPurpose || storedIds) {
        const purposeId = storedPurpose?.id ?? "custom";
        return {
            purposeId,
            componentIds: storedIds ?? storedPurpose?.componentIds ?? [...BASE_COMPONENTS],
            profile,
            gpio: Number.isFinite(Number(meta.gpio)) ? Number(meta.gpio) : null,
            pins: numberMap(meta.pins),
            uart: numberMap(meta.uart),
            exact: true,
            nextStep: "board",
        };
    }
    const candidates = ESP_PURPOSES.filter((p) => p.profile === profile && p.id !== "custom");
    if (profile !== "custom" && candidates.length === 1) {
        const purpose = candidates[0];
        return {
            purposeId: purpose.id,
            componentIds: [...purpose.componentIds],
            profile,
            gpio: null,
            pins: {},
            uart: {},
            exact: false,
            nextStep: "board",
        };
    }
    return {
        purposeId: "custom",
        componentIds: [...BASE_COMPONENTS],
        profile,
        gpio: null,
        pins: {},
        uart: {},
        exact: false,
        nextStep: "hardware",
    };
}
/** Métadonnées à enregistrer sur l'appareil (création et chaque modification). */
export function setupMeta(input) {
    const meta = {
        purposeId: input.purposeId,
        componentIds: [...input.componentIds],
        setupVersion: SETUP_VERSION,
    };
    if (input.gpio != null && Number.isFinite(input.gpio))
        meta.gpio = input.gpio;
    if (input.pins)
        meta.pins = { ...input.pins };
    if (input.board)
        meta.board = input.board;
    if (input.wifiId)
        meta.wifiId = input.wifiId;
    if (typeof input.esphomeYaml === "string")
        meta.esphomeYaml = input.esphomeYaml;
    if (input.esphomeExtras?.length)
        meta.esphomeExtras = [...input.esphomeExtras];
    if (input.ble)
        meta.ble = { ...input.ble };
    return meta;
}

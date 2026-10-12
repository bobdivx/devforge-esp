// Généré par scripts/build-shared.mjs depuis web/i18n/index.ts — ne pas modifier à la main.
/**
 * i18n DevForgeESP — dictionnaire côté client (site statique), partagé par les islands,
 * les pages Astro (rendu FR au build, puis traduction des [data-i18n] au chargement) et web/lib.
 *
 *  - fr.ts est la source (langue par défaut), en.ts doit avoir exactement les mêmes clés
 *    (scripts/test-i18n.mjs échoue sinon).
 *  - Paramètres : « {nom} » ; pluriel : « {n|appareil|appareils} » (Intl.PluralRules de la locale).
 *  - Le changement de langue recharge la page : les libellés calculés au chargement des modules
 *    (constantes de web/lib) prennent ainsi la bonne langue sans abonnement.
 *  - Côté serveur / build / tests Node : toujours « fr ».
 */
import { options as preactOptions } from "preact";
import { fr } from "./fr.mjs";
import { en } from "./en.mjs";
export const LOCALES = ["fr", "en"];
export const DEFAULT_LOCALE = "fr";
export const LOCALE_STORAGE_KEY = "dfesp_lang";
const DICTS = { fr, en };
function isLocale(value) {
    return value === "fr" || value === "en";
}
/** Choix mémorisé, sinon navigator.languages (première langue fr/en), sinon français. */
export function detectLocale() {
    if (typeof window === "undefined" || typeof navigator === "undefined")
        return DEFAULT_LOCALE;
    try {
        const stored = window.localStorage?.getItem(LOCALE_STORAGE_KEY);
        if (isLocale(stored))
            return stored;
    }
    catch {
        /* stockage indisponible (navigation privée stricte) */
    }
    const prefs = navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const lang of prefs) {
        const base = String(lang || "").toLowerCase().slice(0, 2);
        if (isLocale(base))
            return base;
    }
    return DEFAULT_LOCALE;
}
let current = detectLocale();
export function getLocale() {
    return current;
}
/** Locale BCP 47 pour Intl. */
export function intlLocale(locale = current) {
    return locale === "en" ? "en-GB" : "fr-FR";
}
/** Usage interne / tests : change la locale sans recharger. */
export function setLocaleForTests(locale) {
    current = locale;
    serverIndex = null;
}
/** Mémorise la langue (localStorage) puis recharge la page. */
export function setLocale(locale) {
    if (!isLocale(locale))
        return;
    try {
        window.localStorage?.setItem(LOCALE_STORAGE_KEY, locale);
    }
    catch {
        /* ignore */
    }
    if (locale === current)
        return;
    window.location.reload();
}
const plurals = new Map();
function pluralOf(n) {
    let rules = plurals.get(current);
    if (!rules) {
        rules = new Intl.PluralRules(intlLocale());
        plurals.set(current, rules);
    }
    return rules.select(n);
}
export function format(message, params) {
    if (!params)
        return message;
    return message.replace(/\{(\w+)(?:\|([^|{}]*)\|([^|{}]*))?\}/g, (whole, name, one, other) => {
        if (!(name in params))
            return whole;
        const value = params[name];
        if (one !== undefined)
            return pluralOf(Number(value)) === "one" ? one : (other ?? one);
        if (value == null || typeof value === "boolean")
            return "";
        return String(value);
    });
}
/** Traduit une clé du dictionnaire (repli : français, puis la clé). */
export function t(key, params) {
    const message = DICTS[current][key] ?? fr[key] ?? String(key);
    return format(message, params);
}
/** Hook des islands Preact : la langue ne change qu'au rechargement, t() suffit. */
export function useT() {
    return t;
}
let serverIndex = null;
function escapeRe(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function buildServerIndex() {
    const exact = new Map();
    const patterns = [];
    for (const [key, text] of Object.entries(fr)) {
        if (!/\{\w+\}/.test(text)) {
            if (!exact.has(text))
                exact.set(text, key);
            continue;
        }
        const names = [];
        const parts = text.split(/\{(\w+)\}/);
        let source = "";
        parts.forEach((part, i) => {
            if (i % 2) {
                names.push(part);
                source += "([\\s\\S]*?)";
            }
            else
                source += escapeRe(part);
        });
        // Gabarits trop vagues (« {p0} », « {a} · {b} ») : ignorés.
        if (parts.filter((_, i) => i % 2 === 0).join("").replace(/[\s·:,.()\-–—]/g, "").length < 3)
            continue;
        patterns.push({ key, names, re: new RegExp(`^${source}$`) });
    }
    // Les gabarits les plus longs (les plus spécifiques) d'abord.
    patterns.sort((a, b) => b.re.source.length - a.re.source.length);
    return { exact, patterns };
}
/** Traduit un texte français venu du serveur ; inconnu : rendu tel quel. */
export function tServer(text, depth = 0) {
    const value = typeof text === "string" ? text : text == null ? "" : String(text);
    if (current === DEFAULT_LOCALE || !value.trim() || depth > 3)
        return value;
    serverIndex ??= buildServerIndex();
    const trimmed = value.trim();
    const key = serverIndex.exact.get(trimmed);
    if (key)
        return value.replace(trimmed, DICTS[current][key] ?? trimmed);
    for (const pattern of serverIndex.patterns) {
        const match = pattern.re.exec(trimmed);
        if (!match)
            continue;
        const params = {};
        pattern.names.forEach((name, i) => {
            params[name] = tServer(match[i + 1], depth + 1);
        });
        return value.replace(trimmed, format(DICTS[current][pattern.key] ?? trimmed, params));
    }
    return value;
}
/** Message d'une erreur (Error, chaîne, inconnu) traduit pour l'affichage. */
export function errorText(error, fallbackKey) {
    const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
    if (!message && fallbackKey)
        return t(fallbackKey);
    return tServer(message);
}
function toDate(value) {
    if (value == null || value === "")
        return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}
export function formatDateTime(value, options) {
    const date = toDate(value);
    if (!date)
        return value == null ? "" : String(value);
    return date.toLocaleString(intlLocale(), options);
}
export function formatDate(value, options) {
    const date = toDate(value);
    if (!date)
        return value == null ? "" : String(value);
    return date.toLocaleDateString(intlLocale(), options);
}
export function formatTime(value, options) {
    const date = toDate(value);
    if (!date)
        return value == null ? "" : String(value);
    return date.toLocaleTimeString(intlLocale(), options);
}
export function formatNumber(value, options) {
    if (value == null || !Number.isFinite(value))
        return value == null ? "" : String(value);
    return value.toLocaleString(intlLocale(), options);
}
/** Nombre à décimales fixes (remplace toFixed pour l'affichage). */
export function formatFixed(value, digits) {
    return formatNumber(value, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
/** « il y a 3 min » / « 3 min ago ». */
export function formatRelative(value, unit) {
    return new Intl.RelativeTimeFormat(intlLocale(), { numeric: "auto" }).format(value, unit);
}
// Hydratation des islands rendues en français au build : en anglais, on vide le HTML SSR
// juste avant que Preact ne s'y attache (hook interne « _root » = options.__), sinon les
// attributs (placeholder, aria-label, title) resteraient en français.
if (typeof window !== "undefined" && current !== DEFAULT_LOCALE) {
    const hooks = preactOptions;
    const previous = hooks.__;
    hooks.__ = (vnode, parent) => {
        if (parent?.localName === "astro-island" &&
            parent.hasAttribute("ssr") &&
            parent.getAttribute("client") !== "only" &&
            !parent.querySelector("astro-slot, template[data-astro-template]")) {
            parent.textContent = "";
        }
        previous?.(vnode, parent);
    };
}

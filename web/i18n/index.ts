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
import { fr } from "./fr";
import { en } from "./en";

export type Locale = "fr" | "en";
export type MessageKey = keyof typeof fr;
export type Params = Record<string, unknown>;

export const LOCALES: readonly Locale[] = ["fr", "en"];
export const DEFAULT_LOCALE: Locale = "fr";
export const LOCALE_STORAGE_KEY = "dfesp_lang";

const DICTS: Record<Locale, Record<string, string>> = { fr, en };

function isLocale(value: unknown): value is Locale {
  return value === "fr" || value === "en";
}

/** Choix mémorisé, sinon navigator.languages (première langue fr/en), sinon français. */
export function detectLocale(): Locale {
  if (typeof window === "undefined" || typeof navigator === "undefined") return DEFAULT_LOCALE;
  try {
    const stored = window.localStorage?.getItem(LOCALE_STORAGE_KEY);
    if (isLocale(stored)) return stored;
  } catch {
    /* stockage indisponible (navigation privée stricte) */
  }
  const prefs = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const lang of prefs) {
    const base = String(lang || "").toLowerCase().slice(0, 2);
    if (isLocale(base)) return base;
  }
  return DEFAULT_LOCALE;
}

let current: Locale = detectLocale();

export function getLocale(): Locale {
  return current;
}

/** Locale BCP 47 pour Intl. */
export function intlLocale(locale: Locale = current): string {
  return locale === "en" ? "en-GB" : "fr-FR";
}

/** Usage interne / tests : change la locale sans recharger. */
export function setLocaleForTests(locale: Locale): void {
  current = locale;
  serverIndex = null;
}

/** Mémorise la langue (localStorage) puis recharge la page. */
export function setLocale(locale: Locale): void {
  if (!isLocale(locale)) return;
  try {
    window.localStorage?.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    /* ignore */
  }
  if (locale === current) return;
  window.location.reload();
}

const plurals = new Map<Locale, Intl.PluralRules>();
function pluralOf(n: number): string {
  let rules = plurals.get(current);
  if (!rules) {
    rules = new Intl.PluralRules(intlLocale());
    plurals.set(current, rules);
  }
  return rules.select(n);
}

export function format(message: string, params?: Params): string {
  if (!params) return message;
  return message.replace(/\{(\w+)(?:\|([^|{}]*)\|([^|{}]*))?\}/g, (whole, name: string, one?: string, other?: string) => {
    if (!(name in params)) return whole;
    const value = params[name];
    if (one !== undefined) return pluralOf(Number(value)) === "one" ? one : (other ?? one);
    if (value == null || typeof value === "boolean") return "";
    return String(value);
  });
}

/** Traduit une clé du dictionnaire (repli : français, puis la clé). */
export function t(key: MessageKey, params?: Params): string {
  const message = DICTS[current][key] ?? fr[key] ?? String(key);
  return format(message, params);
}

/** Hook des islands Preact : la langue ne change qu'au rechargement, t() suffit. */
export function useT(): typeof t {
  return t;
}

// ── Textes renvoyés par le serveur (erreurs d'API, étapes de compilation, notes…) ──
// Le serveur répond en français ; on retrouve la clé par le texte français exact ou par
// un gabarit (« {p0} est obligatoire. »), puis on rend la version de la locale active.

interface ServerPattern {
  key: string;
  names: string[];
  re: RegExp;
}
let serverIndex: { exact: Map<string, string>; patterns: ServerPattern[] } | null = null;

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildServerIndex() {
  const exact = new Map<string, string>();
  const patterns: ServerPattern[] = [];
  for (const [key, text] of Object.entries(fr)) {
    if (!/\{\w+\}/.test(text)) {
      if (!exact.has(text)) exact.set(text, key);
      continue;
    }
    const names: string[] = [];
    const parts = text.split(/\{(\w+)\}/);
    let source = "";
    parts.forEach((part, i) => {
      if (i % 2) {
        names.push(part);
        source += "([\\s\\S]*?)";
      } else source += escapeRe(part);
    });
    // Gabarits trop vagues (« {p0} », « {a} · {b} ») : ignorés.
    if (parts.filter((_, i) => i % 2 === 0).join("").replace(/[\s·:,.()\-–—]/g, "").length < 3) continue;
    patterns.push({ key, names, re: new RegExp(`^${source}$`) });
  }
  // Les gabarits les plus longs (les plus spécifiques) d'abord.
  patterns.sort((a, b) => b.re.source.length - a.re.source.length);
  return { exact, patterns };
}

/** Traduit un texte français venu du serveur ; inconnu : rendu tel quel. */
export function tServer(text: unknown, depth = 0): string {
  const value = typeof text === "string" ? text : text == null ? "" : String(text);
  if (current === DEFAULT_LOCALE || !value.trim() || depth > 3) return value;
  serverIndex ??= buildServerIndex();
  const trimmed = value.trim();
  const key = serverIndex.exact.get(trimmed);
  if (key) return value.replace(trimmed, DICTS[current][key] ?? trimmed);
  for (const pattern of serverIndex.patterns) {
    const match = pattern.re.exec(trimmed);
    if (!match) continue;
    const params: Params = {};
    pattern.names.forEach((name, i) => {
      params[name] = tServer(match[i + 1], depth + 1);
    });
    return value.replace(trimmed, format(DICTS[current][pattern.key] ?? trimmed, params));
  }
  return value;
}

/** Message d'une erreur (Error, chaîne, inconnu) traduit pour l'affichage. */
export function errorText(error: unknown, fallbackKey?: MessageKey): string {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (!message && fallbackKey) return t(fallbackKey);
  return tServer(message);
}

// ── Dates et nombres (Intl, locale active) ──

type DateInput = Date | string | number | null | undefined;
function toDate(value: DateInput): Date | null {
  if (value == null || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateTime(value: DateInput, options?: Intl.DateTimeFormatOptions): string {
  const date = toDate(value);
  if (!date) return value == null ? "" : String(value);
  return date.toLocaleString(intlLocale(), options);
}

export function formatDate(value: DateInput, options?: Intl.DateTimeFormatOptions): string {
  const date = toDate(value);
  if (!date) return value == null ? "" : String(value);
  return date.toLocaleDateString(intlLocale(), options);
}

export function formatTime(value: DateInput, options?: Intl.DateTimeFormatOptions): string {
  const date = toDate(value);
  if (!date) return value == null ? "" : String(value);
  return date.toLocaleTimeString(intlLocale(), options);
}

export function formatNumber(value: number | null | undefined, options?: Intl.NumberFormatOptions): string {
  if (value == null || !Number.isFinite(value)) return value == null ? "" : String(value);
  return value.toLocaleString(intlLocale(), options);
}

/** Nombre à décimales fixes (remplace toFixed pour l'affichage). */
export function formatFixed(value: number | null | undefined, digits: number): string {
  return formatNumber(value, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** « il y a 3 min » / « 3 min ago ». */
export function formatRelative(value: number, unit: Intl.RelativeTimeFormatUnit): string {
  return new Intl.RelativeTimeFormat(intlLocale(), { numeric: "auto" }).format(value, unit);
}

// Hydratation des islands rendues en français au build : en anglais, on vide le HTML SSR
// juste avant que Preact ne s'y attache (hook interne « _root » = options.__), sinon les
// attributs (placeholder, aria-label, title) resteraient en français.
if (typeof window !== "undefined" && current !== DEFAULT_LOCALE) {
  const hooks = preactOptions as unknown as { __?: (vnode: unknown, parent: Element) => void };
  const previous = hooks.__;
  hooks.__ = (vnode, parent) => {
    if (
      parent?.localName === "astro-island" &&
      parent.hasAttribute("ssr") &&
      parent.getAttribute("client") !== "only" &&
      !parent.querySelector("astro-slot, template[data-astro-template]")
    ) {
      parent.textContent = "";
    }
    previous?.(vnode, parent);
  };
}

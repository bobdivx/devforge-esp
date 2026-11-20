import { t, type MessageKey } from "../i18n";
export type Role = "admin" | "owner" | "staff" | "guest";
export type Space = "accueil" | "flotte" | "projets" | "admin" | "compte";

export interface Tile {
  href: string;
  title: string;
  hint: string;
}

export interface SessionPayload {
  user: { id: string; name: string; email: string; role: string } | null;
  demo?: boolean;
}

export function roleOf(session: SessionPayload | null | undefined): Role {
  const role = session?.user?.role;
  if (role === "admin" || role === "owner" || role === "staff" || role === "guest") return role;
  return "guest";
}

export function spaceOf(path: string): Space {
  const page = path.replace(/\/$/, "") || "/";
  if (page === "/accueil" || page === "/") return "accueil";
  if (page === "/connexion" || page === "/inscription") return "compte";
  if (page === "/admin" || page.startsWith("/admin/")) return "admin";
  if (page === "/prod" || page === "/lab") return "projets";
  if (page === "/appareils" || page.startsWith("/appareils/")) return "flotte";
  return "accueil";
}

/** staff = ancien member : flotte et projets ouverts, admin fermé. */
export function canEnter(role: Role, space: Space): boolean {
  if (space === "accueil" || space === "compte") return true;
  if (space === "flotte" || space === "projets") return role !== "guest";
  return role === "admin";
}

export const SPACE_TILES: Tile[] = [
  { href: "/prod", title: "Prod", hint: t("spaces.installations_service") },
  { href: "/lab", title: "Lab", hint: t("spaces.testing") },
  { href: "/admin", title: "Admin", hint: t("common.platform") },
];

export const FLOTTE_TILES: Tile[] = [
  { href: "/appareils", title: t("common.devices"), hint: t("spaces.device_status") },
  { href: "/appareils/flash", title: t("spaces.new_esp"), hint: t("spaces.guided_wizard") },
  { href: "/appareils/composants", title: t("common.components"), hint: t("spaces.catalog_wiring") },
];

export const PROJETS_TILES: Tile[] = [
  { href: "/prod", title: "Prod", hint: t("spaces.devices_service") },
  { href: "/lab", title: "Lab", hint: t("spaces.testing") },
];

export const ADMIN_TILES: Tile[] = [
  { href: "/admin", title: t("common.administration"), hint: "Menu" },
  { href: "/admin/comptes", title: t("common.accounts"), hint: t("spaces.users") },
  { href: "/admin/mqtt", title: "MQTT", hint: t("spaces.broker_test") },
  { href: "/admin/wifi", title: t("common.default_wi_fi"), hint: t("common.encrypted_secrets") },
  { href: "/admin/home-assistant", title: "Home Assistant", hint: t("spaces.token_link") },
  { href: "/admin/reglages", title: t("common.settings"), hint: t("common.firmware_defaults") },
  { href: "/admin/firmwares", title: "Firmwares", hint: t("common.ota_artifacts") },
  { href: "/admin/catalogue", title: t("common.esphome_catalog_2"), hint: t("spaces.sync") },
];

export function tilesOf(space: Space): Tile[] {
  if (space === "flotte") return FLOTTE_TILES;
  if (space === "projets") return PROJETS_TILES;
  if (space === "admin") return ADMIN_TILES;
  return SPACE_TILES;
}

/** Menu principal (bureau, mobile, barre du bas) — une seule source. */
export interface MainNavItem {
  href: string;
  label: string;
  /** Clé i18n du libellé (pages Astro : traduction des [data-i18n] au chargement). */
  labelKey: MessageKey;
  /** Préfixes de chemin qui rendent l'entrée active. */
  match: string[];
}

export const MAIN_NAV: MainNavItem[] = (
  [
  { href: "/accueil", labelKey: "nav.home", match: ["/accueil"] },
  { href: "/prod", labelKey: "nav.prod", match: ["/prod"] },
  { href: "/lab", labelKey: "nav.lab", match: ["/lab"] },
  { href: "/appareils", labelKey: "nav.devices", match: ["/appareils"] },
  { href: "/installer/grok-puck", labelKey: "nav.puck", match: ["/installer"] },
  { href: "/catalogue", labelKey: "nav.catalog", match: ["/catalogue"] },
  { href: "/admin", labelKey: "nav.admin", match: ["/admin"] },
  ] satisfies Omit<MainNavItem, "label">[]
).map((item) => ({ ...item, label: t(item.labelKey) }));

export function navActive(item: MainNavItem, path: string): boolean {
  if (!path) return false;
  const page = path.replace(/\/$/, "") || "/";
  if (item.href === "/accueil" && page === "/") return true;
  return item.match.some((m) => page === m || page.startsWith(`${m}/`));
}

export interface NavGroup {
  id: string;
  label: string;
  items: Tile[];
}

/** Liens stables du menu : le rôle décide, pas la page ouverte. */
export function navGroups(role: Role | null): NavGroup[] {
  const groups: NavGroup[] = [];
  if (!role || role === "guest") {
    return [{ id: "espace", label: t("common.space"), items: SPACE_TILES.filter((t) => t.href !== "/admin") }];
  }
  groups.push({ id: "flotte", label: t("common.devices"), items: FLOTTE_TILES });
  if (role === "admin") {
    groups.push({ id: "admin", label: "Admin", items: ADMIN_TILES.filter((t) => t.href !== "/admin") });
  }
  return groups;
}

export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body != null && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const response = await fetch(path, { credentials: "include", ...init, headers });
  const payload = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : t("spaces.request_refused"));
  }
  return payload;
}

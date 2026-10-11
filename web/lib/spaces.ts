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
  if (page === "/projets" || page.startsWith("/projets/")) return "projets";
  if (page === "/appareils" || page.startsWith("/appareils/") || page === "/flotte" || page.startsWith("/flotte/")) return "flotte";
  return "accueil";
}

/** staff = ancien member : flotte et projets ouverts, admin fermé. */
export function canEnter(role: Role, space: Space): boolean {
  if (space === "accueil" || space === "compte") return true;
  if (space === "flotte" || space === "projets") return role !== "guest";
  return role === "admin";
}

export const SPACE_TILES: Tile[] = [
  { href: "/projets", title: "Prod", hint: "Installations en service" },
  { href: "/lab", title: "Lab", hint: "Essais" },
  { href: "/admin", title: "Admin", hint: "Plateforme" },
];

export const FLOTTE_TILES: Tile[] = [
  { href: "/appareils", title: "Appareils", hint: "État des appareils" },
  { href: "/appareils/flash", title: "Nouvel ESP", hint: "Wizard guidé" },
  { href: "/appareils/composants", title: "Composants", hint: "Catalogue & câblage" },
];

export const PROJETS_TILES: Tile[] = [
  { href: "/projets", title: "Projets", hint: "Liste" },
  { href: "/projets/nouveau", title: "Nouveau", hint: "Créer un projet" },
];

export const ADMIN_TILES: Tile[] = [
  { href: "/admin", title: "Administration", hint: "Menu" },
  { href: "/admin/comptes", title: "Comptes", hint: "Utilisateurs" },
  { href: "/admin/mqtt", title: "MQTT", hint: "Courtier et test" },
  { href: "/admin/wifi", title: "Wi-Fi par défaut", hint: "Secrets chiffrés" },
  { href: "/admin/home-assistant", title: "Home Assistant", hint: "Jeton et lien" },
  { href: "/admin/reglages", title: "Réglages", hint: "Défauts firmware" },
  { href: "/admin/firmwares", title: "Firmwares", hint: "Artefacts OTA" },
  { href: "/admin/catalogue", title: "Catalogue ESPHome", hint: "Synchronisation" },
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
  /** Préfixes de chemin qui rendent l'entrée active. */
  match: string[];
}

export const MAIN_NAV: MainNavItem[] = [
  { href: "/accueil", label: "Accueil", match: ["/accueil"] },
  { href: "/projets", label: "Prod", match: ["/projets"] },
  { href: "/lab", label: "Lab", match: ["/lab"] },
  { href: "/appareils", label: "Appareils", match: ["/appareils", "/flotte"] },
  { href: "/catalogue", label: "Catalogue", match: ["/catalogue"] },
  { href: "/admin", label: "Admin", match: ["/admin"] },
];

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
    return [{ id: "espace", label: "Espace", items: SPACE_TILES.filter((t) => t.href !== "/admin") }];
  }
  groups.push({ id: "flotte", label: "Appareils", items: FLOTTE_TILES });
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
    throw new Error(typeof payload.error === "string" ? payload.error : "Requête refusée.");
  }
  return payload;
}

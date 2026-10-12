/** @jsxImportSource preact */
import type { ComponentChildren } from "preact";
import { Cpu, FolderKanban, Home, Radio, Settings2, Shield, Usb, Users } from "lucide-preact";
import { useEffect, useState } from "preact/hooks";
import {
  ADMIN_TILES,
  SPACE_TILES,
  apiJson,
  canEnter,
  roleOf,
  type Role,
  type SessionPayload,
  type Tile,
} from "../lib/spaces";
import { t } from "../i18n";

type Tone = "ok" | "warn" | "bad" | "muted";
type Accent = "teal" | "sky" | "amber" | "rose" | "lime" | "slate";

const TILE_ICONS: Record<string, typeof Cpu> = {
  Flotte: Cpu,
  Prod: FolderKanban,
  Appareils: Cpu,
  "Flash USB": Usb,
  "Nouvel ESP": Usb,
  Cartes: Cpu,
  Composants: Cpu,
  Projets: FolderKanban,
  Nouveau: FolderKanban,
  Admin: Shield,
  Administration: Shield,
  Comptes: Users,
  MQTT: Radio,
  "Home Assistant": Home,
  Réglages: Settings2,
  Firmwares: Usb,
};

const ACCENTS: Record<string, Accent> = {
  Flotte: "teal",
  Prod: "amber",
  Appareils: "teal",
  "Flash USB": "sky",
  "Nouvel ESP": "sky",
  Cartes: "sky",
  Composants: "lime",
  Projets: "amber",
  Nouveau: "lime",
  Admin: "slate",
  Administration: "slate",
  Comptes: "slate",
  MQTT: "sky",
  "Home Assistant": "amber",
  Réglages: "slate",
  Firmwares: "amber",
};

const ACCENT_CLASS: Record<Accent, string> = {
  teal: "bg-teal-soft text-teal",
  sky: "bg-sky-soft text-sky",
  amber: "bg-amber-soft text-amber",
  rose: "bg-rose-soft text-rose",
  lime: "bg-lime-soft text-[#3f6212]",
  slate: "bg-base-200 text-secondary",
};

function roleLabel(role: Role): string {
  if (role === "admin") return t("common.administration");
  if (role === "owner") return t("spaces.owner");
  if (role === "staff") return t("common.team");
  return t("spaces.visitor");
}

function TileGlyph({ title }: { title: string }) {
  const Icon = TILE_ICONS[title];
  if (!Icon) return null;
  return <Icon size={22} strokeWidth={1.9} aria-hidden="true" />;
}

export function Banner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div class="rounded-2xl border border-error/25 bg-error/5 px-4 py-3 text-sm text-error" role="alert">
      {message}
    </div>
  );
}

export function Loading({ label }: { label: string }) {
  return <p class="text-sm text-base-content/60">{label}</p>;
}

export function Field({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <label class="flex flex-col gap-1.5 text-sm">
      <span class="font-medium">{label}</span>
      {children}
    </label>
  );
}

export function AppTile({
  tile,
  status,
  tone,
  locked,
}: {
  tile: Tile;
  status: string;
  tone: Tone;
  locked?: boolean;
}) {
  const accent = ACCENTS[tile.title] ?? "slate";
  const dot =
    tone === "bad" ? "bg-error" : tone === "warn" ? "bg-warning" : tone === "ok" ? "bg-success" : "bg-base-300";
  const body = (
    <>
      <span class={`hub-tile-icon ${ACCENT_CLASS[accent]}`}>
        <TileGlyph title={tile.title} />
      </span>
      <span class={`hub-tile-dot ${dot}`} aria-hidden="true" />
      <span class="mt-auto block w-full">
        <span class="block truncate font-display text-base font-bold tracking-tight">{tile.title}</span>
        <span class="mt-0.5 block truncate text-xs text-base-content/55">{status || tile.hint}</span>
      </span>
    </>
  );
  if (locked) {
    return (
      <div class="hub-tile" aria-disabled="true">
        {body}
      </div>
    );
  }
  return (
    <a href={tile.href} class="hub-tile">
      {body}
    </a>
  );
}

export function Locked({ space }: { space: "admin" | "flotte" | "projets" }) {
  const title =
    space === "admin" ? t("spaces.admin_area") : space === "flotte" ? t("spaces.devices_area") : t("spaces.projects_area");
  const detail =
    space === "admin"
      ? t("spaces.platform_account_only")
      : t("spaces.sign_team_account_continue");
  return (
    <div class="surface p-6">
      <p class="page-kicker">{title}</p>
      <h2 class="mt-1 font-display text-3xl font-bold">{t("spaces.restricted_access")}</h2>
      <p class="mt-2 max-w-xl text-base-content/70">{detail}</p>
      <div class="mt-5 flex flex-wrap gap-2">
        <a class="btn btn-primary min-h-12 rounded-2xl px-5" href="/accueil">
          {t("common.home")}
        </a>
        <a class="btn btn-ghost min-h-12 rounded-2xl" href="/connexion">
          {t("common.sign")}
        </a>
      </div>
    </div>
  );
}

export function useGuard(space: "admin" | "flotte" | "projets") {
  const [session, setSession] = useState<SessionPayload | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let stopped = false;
    void apiJson<SessionPayload>("/api/session")
      .then((data) => {
        if (!stopped) setSession(data);
      })
      .catch(() => {
        if (!stopped) setSession({ user: null, demo: true });
      })
      .finally(() => {
        if (!stopped) setLoading(false);
      });
    return () => {
      stopped = true;
    };
  }, []);
  const role = roleOf(session);
  return {
    loading,
    session,
    role,
    denied: !loading && !canEnter(role, space),
  };
}

interface FleetStats {
  online: number;
  offline: number;
  alerting: number;
  total: number;
}

export function HomeSpaces() {
  const [session, setSession] = useState<SessionPayload | null>(null);
  const [stats, setStats] = useState<FleetStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let stopped = false;
    async function load() {
      try {
        const nextSession = await apiJson<SessionPayload>("/api/session");
        if (stopped) return;
        setSession(nextSession);
        const role = roleOf(nextSession);
        if (canEnter(role, "flotte")) {
          try {
            const nextStats = await apiJson<FleetStats>("/api/fleet/stats");
            if (!stopped) setStats(nextStats);
          } catch {
            if (!stopped) setStats(null);
          }
        }
      } catch (err) {
        if (!stopped) setError(err instanceof Error ? err.message : t("spaces.session_unreachable"));
      } finally {
        if (!stopped) setLoading(false);
      }
    }
    void load();
    return () => {
      stopped = true;
    };
  }, []);

  if (loading) return <Loading label={t("spaces.opening_spaces")} />;

  const role = roleOf(session);

  function statusOf(tile: Tile): { status: string; tone: Tone; locked: boolean } {
    const space = tile.href === "/admin" ? "admin" : tile.href === "/prod" || tile.href === "/lab" ? "projets" : "flotte";
    const locked = !canEnter(role, space);
    if (locked) return { status: t("spaces.restricted"), tone: "muted", locked: true };
    if (tile.href === "/appareils" && stats) {
      if (stats.alerting > 0) return { status: t("spaces.text", { alerting: stats.alerting, p1: stats.alerting > 1 ? "s" : "" }), tone: "warn", locked: false };
      if (stats.total === 0) return { status: t("spaces.no_devices"), tone: "muted", locked: false };
      return {
        status: t("spaces.online", { online: stats.online, total: stats.total }),
        tone: stats.online > 0 ? "ok" : "warn",
        locked: false,
      };
    }
    if (tile.href === "/admin") return { status: t("common.platform"), tone: "ok", locked: false };
    return { status: tile.hint, tone: "ok", locked: false };
  }

  return (
    <div class="flex flex-col gap-5">
      <Banner message={error} />
      <p class="text-sm text-base-content/65">
        {roleLabel(role)}
        {session?.user ? ` · ${session.user.name}` : t("spaces.sign_get_started")}
      </p>

      {session?.user && canEnter(role, "flotte") ? (
        <a
          href="/appareils/flash"
          class="surface flex items-center justify-between gap-4 p-5 transition hover:border-primary/40"
        >
          <div>
            <p class="page-kicker">{t("spaces.main_action")}</p>
            <p class="font-display text-2xl font-bold">{t("spaces.add_esp")}</p>
            <p class="mt-1 text-sm text-base-content/65">
              {t("spaces.guided_wizard_board_use_wiring")}
            </p>
          </div>
          <span class="btn btn-primary min-h-12 shrink-0 rounded-2xl px-5">{t("spaces.get_started")}</span>
        </a>
      ) : null}

      <div class="tile-grid">
        {SPACE_TILES.map((tile) => {
          const state = statusOf(tile);
          return (
            <AppTile
              key={tile.href}
              tile={tile}
              locked={state.locked}
              tone={state.tone}
              status={state.status}
            />
          );
        })}
      </div>
      {!session?.user ? (
        <div class="flex flex-wrap gap-2">
          <a class="btn btn-primary min-h-12 rounded-2xl px-5" href="/connexion">
            {t("common.sign")}
          </a>
          <a class="btn btn-ghost min-h-12 rounded-2xl" href="/demarrage">
            {t("spaces.first_launch")}
          </a>
        </div>
      ) : null}
    </div>
  );
}

export function AdminHubTiles() {
  return (
    <div class="tile-grid">
      {ADMIN_TILES.filter((tile) => tile.href !== "/admin").map((tile) => (
        <AppTile key={tile.href} tile={tile} status={tile.hint} tone="ok" />
      ))}
    </div>
  );
}

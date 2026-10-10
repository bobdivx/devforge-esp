/** @jsxImportSource preact */
import type { ComponentChildren } from "preact";
import { Cpu, FolderKanban, Home, Radio, Settings2, Shield, Usb, Users, Package, Settings, User } from "lucide-preact";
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
import { LiveTile } from "../components/LiveTile";

type Tone = "ok" | "warn" | "bad" | "muted";
type Accent = "teal" | "sky" | "amber" | "rose" | "lime" | "slate";

const TILE_ICONS: Record<string, typeof Cpu> = {
  Flotte: Cpu,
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
  if (role === "admin") return "Administration";
  if (role === "owner") return "Responsable";
  if (role === "staff") return "Équipe";
  return "Visiteur";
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
    space === "admin" ? "Espace administration" : space === "flotte" ? "Espace flotte" : "Espace projets";
  const detail =
    space === "admin"
      ? "Réservé au compte plateforme."
      : "Connectez-vous avec un compte équipe pour continuer.";
  return (
    <div class="surface p-6">
      <p class="page-kicker">{title}</p>
      <h2 class="mt-1 font-display text-3xl font-bold">Accès réservé</h2>
      <p class="mt-2 max-w-xl text-base-content/70">{detail}</p>
      <div class="mt-5 flex flex-wrap gap-2">
        <a class="btn btn-primary min-h-12 rounded-2xl px-5" href="/accueil">
          Accueil
        </a>
        <a class="btn btn-ghost min-h-12 rounded-2xl" href="/connexion">
          Se connecter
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
        if (!stopped) setError(err instanceof Error ? err.message : "Session injoignable.");
      } finally {
        if (!stopped) setLoading(false);
      }
    }
    void load();
    return () => {
      stopped = true;
    };
  }, []);

  if (loading) return <Loading label="Ouverture des espaces…" />;

  const role = roleOf(session);

  function statusOf(tile: Tile): { status: string; tone: Tone; locked: boolean } {
    const space = tile.href === "/admin" ? "admin" : tile.href === "/projets" ? "projets" : "flotte";
    const locked = !canEnter(role, space);
    if (locked) return { status: "Réservé", tone: "muted", locked: true };
    if (tile.href === "/flotte" && stats) {
      if (stats.alerting > 0) return { status: `${stats.alerting} alerte${stats.alerting > 1 ? "s" : ""}`, tone: "warn", locked: false };
      if (stats.total === 0) return { status: "Aucun appareil", tone: "muted", locked: false };
      return {
        status: `${stats.online}/${stats.total} en ligne`,
        tone: stats.online > 0 ? "ok" : "warn",
        locked: false,
      };
    }
    if (tile.href === "/admin") return { status: "Plateforme", tone: "ok", locked: false };
    return { status: tile.hint, tone: "ok", locked: false };
  }

  return (
    <div class="flex flex-col gap-5">
      <Banner message={error} />
      <p class="text-sm text-base-content/65">
        {roleLabel(role)}
        {session?.user ? ` · ${session.user.name}` : " — connectez-vous pour démarrer."}
      </p>

      {session?.user && canEnter(role, "flotte") ? (
        <a
          href="/flotte/flash"
          class="surface flex items-center justify-between gap-4 p-5 transition hover:border-primary/40"
        >
          <div>
            <p class="page-kicker">Action principale</p>
            <p class="font-display text-2xl font-bold">Ajouter un ESP</p>
            <p class="mt-1 text-sm text-base-content/65">
              Wizard guidé : carte → usage → câblage → flash USB.
            </p>
          </div>
          <span class="btn btn-primary min-h-12 shrink-0 rounded-2xl px-5">Commencer</span>
        </a>
      ) : null}

      <div class="tile-grid">
        {SPACE_TILES.map((tile) => {
          const state = statusOf(tile);
          const icons: Record<string, any> = {
            "Flotte": <Cpu size={24} />,
            "Projets": <FolderKanban size={24} />,
            "Administration": <Shield size={24} />,
          };
          
          return (
            <LiveTile
              key={tile.href}
              title={tile.title}
              href={state.locked ? undefined : tile.href}
              icon={icons[tile.title] || <Shield size={24} />}
              status={state.tone === "warn" ? "warning" : state.tone === "ok" ? "online" : "offline"}
              meta={{ value: state.status }}
            />
          );
        })}
      </div>
      {!session?.user ? (
        <div class="flex flex-wrap gap-2">
          <a class="btn btn-primary min-h-12 rounded-2xl px-5" href="/connexion">
            Se connecter
          </a>
          <a class="btn btn-ghost min-h-12 rounded-2xl" href="/demarrage">
            Premier démarrage
          </a>
        </div>
      ) : null}
    </div>
  );
}

export function AdminHubTiles() {
  const icons: Record<string, any> = {
    "Comptes": <User size={24} />,
    "MQTT": <Radio size={24} />,
    "Home Assistant": <Home size={24} />,
    "Réglages": <Settings size={24} />,
    "Firmwares": <Package size={24} />,
  };
  
  return (
    <div class="tile-grid">
      {ADMIN_TILES.filter((tile) => tile.href !== "/admin").map((tile) => (
        <LiveTile
          key={tile.href}
          title={tile.title}
          href={tile.href}
          icon={icons[tile.title] || <Settings size={24} />}
          meta={{ value: tile.hint }}
        />
      ))}
    </div>
  );
}

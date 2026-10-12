/** @jsxImportSource preact */
import { Settings2, Users, Radio, Wifi, Home, Cpu, Unlock, Flame } from "lucide-preact";
import { useEffect, useState } from "preact/hooks";
import { LiveTile } from "../components/LiveTile";
import { Loading, Locked, useGuard } from "./Spaces";

const ADMIN_SECTIONS = [
  {
    href: "/admin/comptes",
    title: "Comptes",
    description: "Gérer les utilisateurs",
    icon: <Users size={28} />,
  },
  {
    href: "/admin/mqtt",
    title: "Courtier MQTT",
    description: "Test et configuration",
    icon: <Radio size={28} />,
  },
  {
    href: "/admin/wifi",
    title: "Wi-Fi par défaut",
    description: "Secrets chiffrés",
    icon: <Wifi size={28} />,
  },
  {
    href: "/admin/home-assistant",
    title: "Home Assistant",
    description: "Jeton et intégration",
    icon: <Home size={28} />,
  },
  {
    href: "/admin/reglages",
    title: "Réglages",
    description: "Défauts firmware",
    icon: <Settings2 size={28} />,
  },
  {
    href: "/admin/firmwares",
    title: "Firmwares",
    description: "Artefacts OTA",
    icon: <Cpu size={28} />,
  },
];

interface PrewarmStatus {
  enabled: boolean;
  state: "idle" | "waiting" | "running";
  target: string | null;
  progress: number;
  detail: string;
  ccache: boolean;
  targets: Record<string, { label: string; status: string; durationSec?: number; error?: string }>;
}

interface CompileStatus {
  prewarm?: PrewarmStatus;
  lock: { held: boolean; jobId?: string | null; instance?: string; sinceSec?: number | null; refreshedAgoSec?: number | null; stale?: string | null };
  queue: { id: string; deviceName: string | null; status: string; progress: number }[];
}

/** Tuile « Débloquer les compilations » : libère le verrou PlatformIO puis annule les jobs orphelins. */
function UnlockCompilations() {
  const [status, setStatus] = useState<CompileStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function load() {
    const res = await fetch("/api/esphome/compile/status", { credentials: "include" });
    if (res.ok) setStatus((await res.json()) as CompileStatus);
  }
  useEffect(() => {
    void load();
  }, []);

  async function unlock() {
    if (!confirm("Libérer le verrou de compilation et annuler les compilations orphelines ?")) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/esphome/unlock", { method: "POST", credentials: "include" });
      const data = (await res.json()) as { lockReleased?: boolean; cancelled?: number; error?: string };
      setMsg(res.ok ? `${data.lockReleased ? "Verrou libéré" : "Aucun verrou"} · ${data.cancelled || 0} compilation(s) orpheline(s) annulée(s).` : data.error || "Échec.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  const lock = status?.lock;
  return (
    <LiveTile
      title="Débloquer les compilations"
      icon={<Unlock size={28} />}
      variant="compact"
      status={lock?.held ? (lock.stale ? "warning" : "online") : "idle"}
    >
      <p class="text-sm text-base-content/65">
        {!status
          ? "Lecture du verrou…"
          : lock?.held
            ? `Verrou tenu par ${lock.jobId || "?"} (${lock.instance}), depuis ${lock.sinceSec ?? "?"} s${lock.stale ? ` — abandonné : ${lock.stale}` : ""}.`
            : "Aucun verrou."}{" "}
        {status ? `${status.queue.length} compilation(s) en cours ou en attente.` : ""}
      </p>
      {msg ? <p class="text-sm text-success">{msg}</p> : null}
      <button class="btn btn-sm btn-warning mt-2 rounded-xl" type="button" disabled={busy} onClick={() => void unlock()}>
        {busy ? <span class="loading loading-spinner loading-xs" /> : null}
        Débloquer les compilations
      </button>
    </LiveTile>
  );
}

/** Tuile « Préparer les outils » : outils ESP-IDF + framework compilés une fois, partagés (ccache). */
function PrepareTools() {
  const [p, setP] = useState<PrewarmStatus | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const res = await fetch("/api/esphome/compile/status", { credentials: "include" });
    if (res.ok) setP(((await res.json()) as CompileStatus).prewarm || null);
  }
  useEffect(() => {
    void load();
  }, []);
  useEffect(() => {
    if (!p || p.state === "idle") return;
    const t = setTimeout(() => void load(), 3000);
    return () => clearTimeout(t);
  }, [p]);

  async function start(force: boolean) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/esphome/prewarm", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ force }),
      });
      if (res.ok) setP((await res.json()) as PrewarmStatus);
    } finally {
      setBusy(false);
    }
  }

  const running = p && p.state !== "idle";
  const entries = p ? Object.entries(p.targets) : [];
  const allDone = entries.length > 0 && entries.every(([, v]) => v.status === "done");
  return (
    <LiveTile title="Préparer les outils" icon={<Flame size={28} />} variant="compact" status={running ? "warning" : allDone ? "online" : "idle"}>
      <p class="text-sm text-base-content/65">
        {!p
          ? "Lecture de l’état…"
          : running
            ? `${p.state === "waiting" ? "En attente d’une compilation" : `${p.detail || "Préparation…"} · ${p.progress} %`}`
            : allDone
              ? "Outils et framework prêts : les compilations suivantes sont rapides."
              : "Compile une fois les outils et le framework (ESP32, C3, S3) pour accélérer toutes les compilations."}
      </p>
      {entries.length ? (
        <ul class="mt-1 flex flex-wrap gap-1.5 text-xs">
          {entries.map(([id, v]) => (
            <li
              key={id}
              class={`rounded-full px-2 py-0.5 ${v.status === "done" ? "bg-success/15 text-success" : v.status === "failed" ? "bg-error/15 text-error" : v.status === "running" ? "bg-warning/15" : "bg-base-200"}`}
              title={v.error || (v.durationSec ? `${Math.round(v.durationSec / 60)} min` : undefined)}
            >
              {v.label} · {v.status === "done" ? "prêt" : v.status === "failed" ? "échec" : v.status === "running" ? "en cours" : "à faire"}
            </li>
          ))}
        </ul>
      ) : null}
      {p && !p.ccache ? <p class="text-xs text-warning">ccache absent de l’image : seul le dossier de build par appareil accélère.</p> : null}
      <div class="mt-2 flex gap-2">
        <button class="btn btn-sm btn-primary rounded-xl" type="button" disabled={busy || Boolean(running)} onClick={() => void start(false)}>
          {running ? <span class="loading loading-spinner loading-xs" /> : null}
          Préparer les outils
        </button>
        {allDone && !running ? (
          <button class="btn btn-sm btn-ghost rounded-xl" type="button" disabled={busy} onClick={() => void start(true)}>
            Refaire
          </button>
        ) : null}
      </div>
    </LiveTile>
  );
}

export function AdminHomeModern() {
  const guard = useGuard("admin");

  if (guard.loading) return <Loading label="Ouverture de l'administration…" />;
  if (guard.denied) return <Locked space="admin" />;

  return (
    <div class="flex flex-col gap-6">
      <div>
        <h2 class="mb-4 text-lg font-semibold">Administration</h2>
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {ADMIN_SECTIONS.map((section) => (
            <LiveTile
              key={section.href}
              title={section.title}
              icon={section.icon}
              href={section.href}
              variant="compact"
            >
              <p class="text-sm text-base-content/65">{section.description}</p>
            </LiveTile>
          ))}
          <UnlockCompilations />
          <PrepareTools />
        </div>
      </div>
    </div>
  );
}

/** @jsxImportSource preact */
import { Settings2, Users, Radio, Wifi, Home, Cpu, Unlock } from "lucide-preact";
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

interface CompileStatus {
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
        </div>
      </div>
    </div>
  );
}

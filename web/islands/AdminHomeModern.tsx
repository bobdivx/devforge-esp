/** @jsxImportSource preact */
import { Settings2, Users, Radio, Wifi, Home, Cpu, Unlock } from "lucide-preact";
import { useEffect, useState } from "preact/hooks";
import { LiveTile } from "../components/LiveTile";
import { Loading, Locked, useGuard } from "./Spaces";
import { t } from "../i18n";

const ADMIN_SECTIONS = [
  {
    href: "/admin/comptes",
    title: t("common.accounts"),
    description: t("adminHomeModern.manage_users"),
    icon: <Users size={28} />,
  },
  {
    href: "/admin/mqtt",
    title: t("common.mqtt_broker"),
    description: t("adminHomeModern.test_configuration"),
    icon: <Radio size={28} />,
  },
  {
    href: "/admin/wifi",
    title: t("common.default_wi_fi"),
    description: t("common.encrypted_secrets"),
    icon: <Wifi size={28} />,
  },
  {
    href: "/admin/home-assistant",
    title: "Home Assistant",
    description: t("adminHomeModern.token_integration"),
    icon: <Home size={28} />,
  },
  {
    href: "/admin/reglages",
    title: t("common.settings"),
    description: t("common.firmware_defaults"),
    icon: <Settings2 size={28} />,
  },
  {
    href: "/admin/firmwares",
    title: "Firmwares",
    description: t("common.ota_artifacts"),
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
    if (!confirm(t("adminHomeModern.release_build_lock_cancel_orphaned"))) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/esphome/unlock", { method: "POST", credentials: "include" });
      const data = (await res.json()) as { lockReleased?: boolean; cancelled?: number; error?: string };
      setMsg(res.ok ? t("adminHomeModern.orphaned_cancelled", { p0: data.lockReleased ? t("adminHomeModern.lock_released") : t("adminHomeModern.no_lock_2"), p1: data.cancelled || 0 }) : data.error || t("adminHomeModern.failed"));
      await load();
    } finally {
      setBusy(false);
    }
  }

  const lock = status?.lock;
  return (
    <LiveTile
      title={t("adminHomeModern.unblock_builds")}
      icon={<Unlock size={28} />}
      variant="compact"
      status={lock?.held ? (lock.stale ? "warning" : "online") : "idle"}
    >
      <p class="text-sm text-base-content/65">
        {!status
          ? t("adminHomeModern.reading_lock")
          : lock?.held
            ? t("adminHomeModern.lock_held_by", { p0: lock.jobId || "?", instance: lock.instance, p2: lock.sinceSec ?? "?", p3: lock.stale ? t("adminHomeModern.stale", { stale: lock.stale }) : "" })
            : t("adminHomeModern.no_lock")}{" "}
        {status ? t("adminHomeModern.running_queued", { length: status.queue.length }) : ""}
      </p>
      {msg ? <p class="text-sm text-success">{msg}</p> : null}
      <button class="btn btn-sm btn-warning mt-2 rounded-xl" type="button" disabled={busy} onClick={() => void unlock()}>
        {busy ? <span class="loading loading-spinner loading-xs" /> : null}
        {t("adminHomeModern.unblock_builds")}
      </button>
    </LiveTile>
  );
}

export function AdminHomeModern() {
  const guard = useGuard("admin");

  if (guard.loading) return <Loading label={t("adminHomeModern.opening_admin_area")} />;
  if (guard.denied) return <Locked space="admin" />;

  return (
    <div class="flex flex-col gap-6">
      <div>
        <h2 class="mb-4 text-lg font-semibold">{t("common.administration")}</h2>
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

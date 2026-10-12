/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { apiJson } from "../lib/spaces";
import { Banner, Loading, Locked, useGuard } from "./Spaces";
import { t, intlLocale } from "../i18n";

interface Firmware {
  id: string;
  chip: string;
  version: string;
  path: string;
  stable: boolean;
  createdAt: string;
}

export function FirmwaresAdmin() {
  const guard = useGuard("admin");
  const [items, setItems] = useState<Firmware[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [build, setBuild] = useState<{ state?: string; step?: string; error?: string; stale?: boolean } | null>(null);

  async function reload() {
    setItems(await apiJson<Firmware[]>("/api/admin/firmwares"));
    setBuild(await apiJson("/api/admin/firmware/build"));
  }

  useEffect(() => {
    if (guard.loading || guard.denied) return;
    let stopped = false;
    void reload()
      .catch((err) => {
        if (!stopped) setError(err instanceof Error ? err.message : t("common.couldn_t_load"));
      })
      .finally(() => {
        if (!stopped) setReady(true);
      });
    return () => {
      stopped = true;
    };
  }, [guard.loading, guard.denied]);

  useEffect(() => {
    if (!build || (build.state !== "queued" && build.state !== "install" && build.state !== "compile")) return;
    const timer = setInterval(() => {
      void apiJson("/api/admin/firmware/build")
        .then((next) => setBuild(next))
        .catch(() => undefined);
    }, 2000);
    return () => clearInterval(timer);
  }, [build?.state]);

  async function compile() {
    setError(null);
    try {
      setBuild(await apiJson("/api/admin/firmware/build", { method: "POST" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.couldn_t_build"));
    }
  }

  async function markStable(id: string) {
    setBusyId(id);
    setError(null);
    try {
      await apiJson(`/api/admin/firmwares/${encodeURIComponent(id)}/stable`, { method: "POST" });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("firmwaresAdmin.couldn_t_update"));
    } finally {
      setBusyId("");
    }
  }

  if (guard.loading || (!ready && !guard.denied)) return <Loading label={t("firmwaresAdmin.loading_firmwares")} />;
  if (guard.denied) return <Locked space="admin" />;

  return (
    <div class="flex flex-col gap-4">
      <Banner message={error} />
      <div class="surface flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p class="font-display text-lg font-bold">{t("firmwaresAdmin.build")}</p>
          <p class="text-sm text-base-content/60">
            {build?.state === "compile" || build?.state === "install" || build?.state === "queued"
              ? t("firmwaresAdmin.running", { p0: build.step || build.state })
              : build?.state === "error"
                ? build.error || t("common.failed")
                : build?.stale
                  ? t("firmwaresAdmin.sketch_newer_than_flashed_binary")
                  : t("firmwaresAdmin.published_binary_up_date_site")}
          </p>
        </div>
        <button class="btn btn-primary min-h-11 rounded-2xl" type="button" onClick={() => void compile()}>
          {t("firmwaresAdmin.build_now")}
        </button>
      </div>
      {items.length === 0 ? (
        <p class="text-sm text-base-content/65">{t("firmwaresAdmin.no_artifacts_saved_run_firmware")}</p>
      ) : (
        <ul class="flex flex-col gap-3">
          {items.map((item) => (
            <li key={item.id} class="surface flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div class="min-w-0">
                <p class="font-display text-lg font-bold">
                  {item.chip} · {item.version}
                </p>
                <p class="truncate text-sm text-base-content/60">{item.path}</p>
                <p class="mt-1 text-xs text-base-content/45">
                  {new Date(item.createdAt).toLocaleString(intlLocale())}
                  {item.stable ? " · stable" : ""}
                </p>
              </div>
              <button
                class="btn btn-outline min-h-11 rounded-2xl"
                type="button"
                disabled={item.stable || busyId === item.id}
                onClick={() => void markStable(item.id)}
              >
                {item.stable ? "Stable" : busyId === item.id ? "…" : t("firmwaresAdmin.mark_stable")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

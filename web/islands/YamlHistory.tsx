import { useEffect, useState } from "preact/hooks";
import { apiJson } from "../lib/spaces";

export interface YamlVersion {
  version: number;
  source: string;
  note: string;
  createdAt: string;
  size: number;
}

const SOURCE_LABEL: Record<string, string> = {
  migration: "Migration",
  wizard: "Assistant",
  editor: "Éditeur",
  import: "Import",
  catalog: "Catalogue",
  api: "API",
  update: "Mise à jour",
  troubleshoot: "Dépannage",
};

function when(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}

/** Historique simple des versions du YAML ESPHome d'un appareil (voir, restaurer). */
export function YamlHistory({ deviceId, current, onRestored }: { deviceId: string; current: number | null; onRestored: () => void | Promise<void> }) {
  const [versions, setVersions] = useState<YamlVersion[] | null>(null);
  const [preview, setPreview] = useState<{ version: number; yaml: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(0);

  useEffect(() => {
    let stopped = false;
    apiJson<{ versions: YamlVersion[] }>(`/api/devices/${encodeURIComponent(deviceId)}/yaml`)
      .then((r) => !stopped && setVersions(r.versions || []))
      .catch((err) => !stopped && setError(err instanceof Error ? err.message : "Historique indisponible."));
    return () => {
      stopped = true;
    };
  }, [deviceId, current]);

  async function show(version: number) {
    if (preview?.version === version) return setPreview(null);
    try {
      const r = await apiJson<{ version: number; yaml: string }>(`/api/devices/${encodeURIComponent(deviceId)}/yaml/${version}`);
      setPreview({ version: r.version, yaml: r.yaml });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Version introuvable.");
    }
  }

  async function restore(version: number) {
    if (!confirm(`Restaurer la version ${version} ? Elle deviendra une nouvelle version courante.`)) return;
    setBusy(version);
    try {
      await apiJson(`/api/devices/${encodeURIComponent(deviceId)}/yaml/${version}/restore`, { method: "POST" });
      setPreview(null);
      await onRestored();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Restauration impossible.");
    } finally {
      setBusy(0);
    }
  }

  return (
    <details class="surface p-4" data-testid="yaml-history">
      <summary class="cursor-pointer text-sm font-medium">
        Historique du YAML{current ? ` · version ${current}` : ""}
      </summary>
      {error ? <p class="mt-2 text-sm text-error">{error}</p> : null}
      {!versions && !error ? <p class="mt-2 text-sm opacity-70">Chargement…</p> : null}
      {versions?.length ? (
        <ul class="mt-3 flex flex-col gap-2">
          {versions.map((v) => (
            <li key={v.version} class="rounded-xl bg-base-200 p-3 text-sm">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-semibold">v{v.version}</span>
                <span class="badge badge-ghost badge-sm">{SOURCE_LABEL[v.source] || v.source}</span>
                <span class="opacity-70">{when(v.createdAt)}</span>
                {v.note ? <span class="opacity-70">· {v.note}</span> : null}
                <span class="ml-auto flex gap-2">
                  <button type="button" class="btn btn-ghost btn-xs" onClick={() => void show(v.version)}>
                    {preview?.version === v.version ? "Masquer" : "Voir"}
                  </button>
                  {v.version !== current ? (
                    <button type="button" class="btn btn-outline btn-xs" disabled={busy !== 0} onClick={() => void restore(v.version)}>
                      {busy === v.version ? "…" : "Restaurer"}
                    </button>
                  ) : (
                    <span class="badge badge-success badge-sm">Courante</span>
                  )}
                </span>
              </div>
              {preview?.version === v.version ? <pre class="mt-2 max-h-80 overflow-auto rounded-lg bg-base-100 p-2 text-xs">{preview.yaml}</pre> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </details>
  );
}

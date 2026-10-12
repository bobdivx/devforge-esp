/** @jsxImportSource preact */
/**
 * Bandeau « Mise à jour disponible » : quand le modèle généré d'un composant versionné évolue
 * (web/lib/yaml-updates.ts), aperçu du diff, « Appliquer » (nouvelle version dans l'historique,
 * fusion sans écraser broches ni noms), puis « Compiler et mettre à jour en OTA ».
 */
import { useMemo, useState } from "preact/hooks";
import { Sparkles } from "lucide-preact";
import { apiJson } from "../lib/spaces";
import { applyUpdates, lineDiff, pendingUpdates } from "../lib/yaml-updates";
import { useCompileAndOta, type OtaDevice } from "../lib/use-compile-ota";
import { OtaProgress } from "./OtaRunner";
import { t } from "../i18n";

export function DiffView({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => lineDiff(before, after), [before, after]);
  return (
    <pre class="max-h-80 overflow-auto rounded-xl bg-base-200/60 p-3 font-mono text-xs leading-5" data-testid="yaml-diff">
      {lines.map((l, i) => (
        <div
          key={i}
          class={l.kind === "add" ? "bg-success/15 text-success" : l.kind === "del" ? "bg-error/10 text-error line-through" : l.kind === "gap" ? "text-base-content/40" : "text-base-content/70"}
        >
          {l.kind === "add" ? "+ " : l.kind === "del" ? "− " : "  "}
          {l.text || " "}
        </div>
      ))}
    </pre>
  );
}

export function YamlUpdateBanner({ device, yaml, onSaved }: { device: OtaDevice; yaml: string; onSaved: () => Promise<void> | void }) {
  const updates = useMemo(() => pendingUpdates(yaml), [yaml]);
  const next = useMemo(() => (updates.length ? applyUpdates(yaml, updates.map((u) => u.id)) : yaml), [yaml, updates]);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{ version: number; yaml: string; labels: string } | null>(null);
  const ota = useCompileAndOta(device);

  if (!updates.length && !saved) return null;

  async function apply() {
    setSaving(true);
    setError("");
    try {
      const labels = updates.map((u) => `${u.label} v${u.from}→v${u.to}`).join(", ");
      const r = await apiJson<{ version: number }>(`/api/devices/${encodeURIComponent(device.id)}/yaml`, {
        method: "PUT",
        body: JSON.stringify({ yaml: next, source: "update", note: t("yamlUpdateBanner.update", { labels }) }),
      });
      setSaved({ version: r.version, yaml: next, labels });
      setOpen(false);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.couldn_t_save"));
    } finally {
      setSaving(false);
    }
  }

  if (saved) {
    return (
      <div class="surface flex flex-col gap-3 p-4" data-testid="yaml-update-saved">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <p class="text-sm">
            <span class="font-semibold">{t("yamlUpdateBanner.version_saved", { version: saved.version })}</span> {t("yamlUpdateBanner.still_needs_built_sent_board", { labels: saved.labels })}
          </p>
          <div class="flex gap-2">
            <button class="btn btn-primary btn-sm rounded-xl" type="button" disabled={ota.busy || ota.phase === "done"} onClick={() => void ota.run(saved.yaml)}>
              {ota.busy ? t("yamlUpdateBanner.progress") : t("yamlUpdateBanner.build_update_over_ota")}
            </button>
            {ota.busy ? null : (
              <button class="btn btn-ghost btn-sm rounded-xl" type="button" onClick={() => setSaved(null)}>
                {t("yamlUpdateBanner.later")}
              </button>
            )}
          </div>
        </div>
        <OtaProgress phase={ota.phase} progress={ota.progress} message={ota.message} error={ota.error} logs={ota.logs} />
      </div>
    );
  }

  return (
    <div class="surface flex flex-col gap-3 border border-primary/30 p-4" data-testid="yaml-update-banner">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="flex items-start gap-3">
          <span class="record-tile-icon">
            <Sparkles size={18} aria-hidden="true" />
          </span>
          <div class="text-sm">
            {updates.map((u) => (
              <p key={u.id} class="font-semibold">
                {t("yamlUpdateBanner.update_available", { label: u.label, summary: u.summary })}
              </p>
            ))}
            <p class="text-base-content/65">{t("yamlUpdateBanner.your_pins_names_settings_are")}</p>
          </div>
        </div>
        <div class="flex gap-2">
          <button class="btn btn-ghost btn-sm rounded-xl" type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? t("yamlUpdateBanner.hide") : t("yamlUpdateBanner.see_changes")}
          </button>
          <button class="btn btn-primary btn-sm rounded-xl" type="button" disabled={saving} onClick={() => void apply()}>
            {saving ? "…" : t("yamlUpdateBanner.apply")}
          </button>
        </div>
      </div>
      {open ? <DiffView before={yaml} after={next} /> : null}
      {error ? <p class="text-sm text-error">{error}</p> : null}
    </div>
  );
}

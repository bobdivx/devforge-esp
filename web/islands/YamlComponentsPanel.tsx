import { Plus, Trash2 } from "lucide-preact";
import { useMemo, useState } from "preact/hooks";
import { insertComponent, overlayFor, removeComponent, type RefChoice } from "../lib/esphome-components";
import { parseEsphomeYaml, type ModelComponent } from "../lib/esphome-model";
import { checkModelPins } from "../lib/pin-engine";
import { domainLabel, EsphomeComponentPicker } from "./EsphomeComponentPicker";
import { LiveTile } from "../components/LiveTile";
import { t } from "../i18n";

const HIDDEN = new Set(["wifi_signal", "wifi_info", "uptime", "status", "restart", "template", "version", "http_request", "homeassistant", "safe_mode", "factory_reset"]);

function pinText(c: ModelComponent) {
  return c.pins.map((p) => `${p.key}: ${p.expander ? `${p.expander}#${p.raw}` : p.gpio != null ? `GPIO${p.gpio}` : p.raw}${p.inverted ? " (inv.)" : ""}`).join(" · ");
}

/** Broches du bus utilisé (rx/tx, sda/scl…), affichées sur le composant. */
function busPins(model: ReturnType<typeof parseEsphomeYaml>, c: ModelComponent) {
  if (!c.bus || c.parent) return "";
  const bus = model.buses.find((b) => b.kind === c.bus?.kind && (c.bus?.id == null || b.id === c.bus.id)) || model.buses.find((b) => b.kind === c.bus?.kind);
  return bus ? bus.pins.map((p) => `${p.key.replace("_pin", "")}: ${p.gpio != null ? `GPIO${p.gpio}` : p.raw}`).join(" · ") + (bus.baud ? ` · ${bus.baud} bauds` : "") : "";
}

/**
 * Composants du YAML ESPHome (dérivés du modèle) : ajout depuis le référentiel avec broches libres
 * suggérées, retrait du bloc correspondant. Le YAML reste la seule source.
 */
export function YamlComponentsPanel({ yaml, onChange }: { yaml: string; onChange: (next: string, info?: string) => void }) {
  const [picking, setPicking] = useState(false);
  const [info, setInfo] = useState<string[]>([]);
  const model = useMemo(() => parseEsphomeYaml(yaml), [yaml]);
  const check = useMemo(() => checkModelPins(model), [model]);
  const shown = model.components.filter((c) => !HIDDEN.has(c.platform) && (c.pins.length || c.bus || c.domain !== "component" || c.parent));

  function pick(choice: RefChoice) {
    const r = insertComponent(yaml, choice);
    const pins = Object.entries(r.pins).map(([k, g]) => `${k} → GPIO${g}`);
    setInfo([t("yamlComponentsPanel.added", { p0: choice.overlay?.name || choice.name, p1: pins.length ? ` (${pins.join(", ")})` : "" }), ...r.notes]);
    setPicking(false);
    onChange(r.yaml);
  }

  function remove(c: ModelComponent) {
    if (!confirm(t("yamlComponentsPanel.remove_from_yaml", { p0: c.name || c.platform }))) return;
    setInfo([t("yamlComponentsPanel.removed_from_yaml", { p0: c.name || c.platform })]);
    onChange(removeComponent(yaml, c));
  }

  return (
    <section class="rounded-2xl border border-base-300 p-4" data-testid="yaml-components">
      <div class="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <p class="text-sm font-semibold">{t("yamlComponentsPanel.yaml_components")}</p>
        <p class="text-xs opacity-60">
          {model.variant || model.platform}
          {model.board ? ` · ${model.board}` : ""} · {model.buses.map((b) => b.kind).join(", ") || t("yamlComponentsPanel.no_bus")}
        </p>
      </div>
      {model.errors.length ? <p class="mb-3 text-sm text-error">{t("yamlComponentsPanel.unreadable_yaml")} {model.errors[0]}</p> : null}
      <div class="tile-grid">
        {shown.map((c) => {
          const overlay = overlayFor(c.platform, c.domain);
          return (
            <div key={`${c.domain}-${c.platform}-${c.index}`} class="record-tile text-left">
              <div class="record-tile-body">
                <div class="record-tile-head">
                  <span class="record-tile-icon" aria-hidden="true">
                    {overlay ? "★" : (c.bus?.kind || "io").slice(0, 3).toUpperCase()}
                  </span>
                  <div class="record-tile-meta">
                    <span class="record-tile-title">{c.name || overlay?.name || c.platform}</span>
                    <span class="record-tile-hint font-mono">
                      {c.platform} · {domainLabel(c.domain === "component" ? null : c.domain)}
                    </span>
                  </div>
                </div>
                {c.bus ? <span class="badge badge-outline badge-sm">{c.bus.kind}{c.bus.id ? ` · ${c.bus.id}` : ""}</span> : null}
                {busPins(model, c) ? <p class="mt-1 font-mono text-xs opacity-75">{busPins(model, c)}</p> : null}
                {c.pins.length ? <p class="mt-1 font-mono text-xs opacity-75">{pinText(c)}</p> : null}
                <button type="button" class="btn btn-ghost btn-xs mt-2 self-start text-error" onClick={() => remove(c)} aria-label={`Retirer ${c.name || c.platform}`}>
                  <Trash2 size={14} aria-hidden="true" /> {t("yamlComponentsPanel.remove")}
                </button>
              </div>
            </div>
          );
        })}
        <LiveTile title={t("common.add")} icon={<Plus size={32} />} variant="add" onClick={() => setPicking(!picking)}>
          <span>{t("yamlComponentsPanel.component_from_esphome_reference")}</span>
        </LiveTile>
      </div>
      {check.conflicts.length ? (
        <p class="mt-3 rounded-2xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          {t("common.pin_used_twice", { p0: check.conflicts.map((c) => `GPIO${c.gpio} (${c.users.join(", ")})`).join(" ; ") })}
        </p>
      ) : null}
      {check.warnings.length ? (
        <ul class="mt-2 text-xs opacity-75">
          {check.warnings.slice(0, 6).map((w, i) => (
            <li key={i}>
              {t("yamlComponentsPanel.gpio", { gpio: w.gpio, who: w.who, text: w.text })}
            </li>
          ))}
        </ul>
      ) : null}
      {info.length ? (
        <ul class="mt-3 rounded-2xl bg-base-200 px-3 py-2 text-xs">
          {info.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      ) : null}
      {picking ? (
        <div class="mt-4">
          <EsphomeComponentPicker onPick={pick} title={t("yamlComponentsPanel.add_from_esphome_reference")} />
        </div>
      ) : null}
    </section>
  );
}

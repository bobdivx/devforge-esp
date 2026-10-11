/** @jsxImportSource preact */
import { Download, Upload, RefreshCw, Check, AlertCircle } from "lucide-preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { fieldsFromYaml, manifestYaml, type YamlDevice } from "../lib/device-yaml";
import { validateEsphomeYaml } from "../lib/esphome-yaml";

/**
 * Éditeur YAML (coloration, validation, import, téléchargement).
 * - mode "dfesp" : fiche DevForge de la page appareil (comportement historique).
 * - mode "esphome" : YAML ESPHome du wizard, contrôlé par le parent (value / onChange).
 */
interface YamlEditorProps {
  initialYaml: string;
  mode?: "dfesp" | "esphome";
  /** Fiche appareil (mode dfesp : régénération et nom de fichier). */
  device?: YamlDevice;
  /** Valeur contrôlée (mode esphome). */
  value?: string;
  onChange?: (yaml: string, errors: string[]) => void;
  /** Régénération personnalisée (mode esphome). */
  onRegenerate?: () => string;
  onApply?: (yaml: string, patches: Record<string, unknown>) => Promise<void>;
  applyLabel?: string;
  fileName?: string;
  title?: string;
  description?: string;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Coloration légère ligne par ligne (clés, commentaires, !secret, !lambda, chaînes, nombres). */
export function highlightYaml(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const comment = line.match(/^(\s*)(#.*)$/);
      if (comment) return `${escapeHtml(comment[1])}<span class="yaml-hl-comment">${escapeHtml(comment[2])}</span>`;
      const match = line.match(/^(\s*(?:-\s+)?)([A-Za-z0-9_.\-]+)(:)(.*)$/);
      let head = "";
      let rest = line;
      if (match) {
        head = `${escapeHtml(match[1])}<span class="yaml-hl-key">${escapeHtml(match[2])}</span>${match[3]}`;
        rest = match[4];
      }
      const hash = rest.search(/\s#/);
      const value = hash >= 0 ? rest.slice(0, hash) : rest;
      const tail = hash >= 0 ? rest.slice(hash) : "";
      let html = escapeHtml(value)
        .replace(/"([^"]*)"/g, '<span class="yaml-hl-string">"$1"</span>')
        .replace(/(!secret|!lambda|!include)(?=\s)/g, '<span class="yaml-hl-tag">$1</span>')
        .replace(/(^|\s)(-?\d+(?:\.\d+)?(?:s|ms|Hz)?)(?=\s*$)/g, '$1<span class="yaml-hl-number">$2</span>')
        .replace(/(^|\s)(true|false|GPIO\d+)(?=\s*$)/g, '$1<span class="yaml-hl-number">$2</span>');
      if (tail) html += `<span class="yaml-hl-comment">${escapeHtml(tail)}</span>`;
      return head + html;
    })
    .join("\n");
}

function validateDfesp(content: string): string[] {
  const errors: string[] = [];
  if (!content.trim()) return ["Le YAML ne peut pas être vide"];
  for (const section of ["dfesp:", "wifi:", "mqtt:"]) {
    if (!content.includes(section)) errors.push(`Section obligatoire manquante : ${section}`);
  }
  const lines = content.split("\n");
  const rootKeys = new Set<string>();
  lines.forEach((line, i) => {
    if (/^\t/.test(line)) errors.push(`Ligne ${i + 1} : utilisez des espaces, pas des tabulations`);
    const match = line.match(/^([a-z_]+):/);
    if (match) {
      if (rootKeys.has(match[1])) errors.push(`Clé dupliquée au niveau racine : ${match[1]}`);
      rootKeys.add(match[1]);
    }
  });
  return errors;
}

export function YamlEditor({
  initialYaml,
  mode = "dfesp",
  device,
  value,
  onChange,
  onRegenerate,
  onApply,
  applyLabel = "Appliquer",
  fileName,
  title,
  description,
}: YamlEditorProps) {
  const controlled = value !== undefined;
  const [inner, setInner] = useState(initialYaml);
  const yaml = controlled ? value : inner;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const validate = (content: string) => (mode === "esphome" ? validateEsphomeYaml(content) : validateDfesp(content));
  const errors = useMemo(() => validate(yaml), [yaml, mode]);
  const highlighted = useMemo(() => `${highlightYaml(yaml)}\n`, [yaml]);

  useEffect(() => {
    if (!controlled) setInner(initialYaml);
  }, [initialYaml]);

  function update(content: string) {
    if (!controlled) setInner(content);
    onChange?.(content, validate(content));
  }

  function handleRegenerate() {
    const fresh = onRegenerate ? onRegenerate() : device ? manifestYaml(device) : yaml;
    update(fresh);
    setMsg({ type: "success", text: "YAML régénéré depuis les choix du wizard" });
  }

  async function handleApply() {
    if (!onApply) return;
    if (errors.length) {
      setMsg({ type: "error", text: `Validation échouée : ${errors.join(", ")}` });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await onApply(yaml, mode === "dfesp" ? fieldsFromYaml(yaml) : {});
      setMsg({ type: "success", text: mode === "esphome" ? "YAML enregistré sur l’appareil" : "YAML appliqué avec succès" });
    } catch (err) {
      setMsg({ type: "error", text: err instanceof Error ? err.message : "Erreur application" });
    } finally {
      setBusy(false);
    }
  }

  function handleExport() {
    const blob = new Blob([yaml], { type: "text/yaml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName || `${device?.deviceKey || "esphome"}.yaml`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMsg({ type: "success", text: "YAML téléchargé" });
  }

  function handleImport() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".yaml,.yml,text/yaml";
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (event) => {
        update(String(event.target?.result ?? ""));
        setMsg({ type: "success", text: `Fichier ${file.name} importé` });
      };
      reader.readAsText(file);
    };
    input.click();
  }

  function syncScroll(e: Event) {
    const area = e.currentTarget as HTMLTextAreaElement;
    if (preRef.current) {
      preRef.current.scrollTop = area.scrollTop;
      preRef.current.scrollLeft = area.scrollLeft;
    }
  }

  return (
    <div class="flex flex-col gap-3">
      <div class="surface p-4">
        <h3 class="font-display text-lg font-bold">{title || "Éditeur YAML"}</h3>
        <p class="mt-1 text-sm text-base-content/65">
          {description ||
            (mode === "esphome"
              ? "YAML ESPHome compilé par le serveur. Wi‑Fi, API et OTA restent en !secret : jamais de mot de passe ici."
              : "Format compatible ESPHome. La fiche unique définit la carte, le Wi-Fi, MQTT, les capteurs et le câblage.")}
        </p>
      </div>

      <div class="flex flex-wrap gap-2">
        {onRegenerate || device ? (
          <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" onClick={handleRegenerate}>
            <RefreshCw size={16} aria-hidden="true" />
            Régénérer
          </button>
        ) : null}
        <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" onClick={handleImport}>
          <Upload size={16} aria-hidden="true" />
          Importer
        </button>
        <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" onClick={handleExport}>
          <Download size={16} aria-hidden="true" />
          {mode === "esphome" ? "Télécharger .yaml" : "Exporter"}
        </button>
        {onApply ? (
          <button
            class="btn btn-primary min-h-11 rounded-2xl"
            type="button"
            disabled={busy || errors.length > 0}
            onClick={() => void handleApply()}
          >
            {busy ? <span class="loading loading-spinner loading-sm" /> : <Check size={16} aria-hidden="true" />}
            {busy ? "Enregistrement…" : applyLabel}
          </button>
        ) : null}
      </div>

      {msg ? (
        <div
          class={`rounded-2xl border px-3 py-2 text-sm ${
            msg.type === "success" ? "border-success/30 bg-success/10 text-success" : "border-error/30 bg-error/10 text-error"
          }`}
        >
          {msg.text}
        </div>
      ) : null}

      {errors.length ? (
        <div class="rounded-2xl border border-warning/30 bg-warning/10 p-3">
          <div class="mb-2 flex items-center gap-2 text-warning">
            <AlertCircle size={18} aria-hidden="true" />
            <span class="font-semibold">Erreurs de validation</span>
          </div>
          <ul class="ml-5 list-disc text-sm text-base-content/70">
            {errors.map((error, index) => (
              <li key={index}>{error}</li>
            ))}
          </ul>
        </div>
      ) : (
        <p class="text-xs text-success">✓ YAML valide (vérification locale ; ESPHome revalide à la compilation)</p>
      )}

      <div class="surface p-3">
        <div class="yaml-editor">
          <pre ref={preRef} class="yaml-editor__hl" aria-hidden="true" dangerouslySetInnerHTML={{ __html: highlighted }} />
          <textarea
            class="yaml-editor__input"
            value={yaml}
            onInput={(e) => update((e.currentTarget as HTMLTextAreaElement).value)}
            onScroll={syncScroll}
            spellcheck={false}
            autoComplete="off"
            aria-label="Contenu YAML"
          />
        </div>
      </div>

      {mode === "dfesp" ? (
        <>
          <div class="surface p-4">
            <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-base-content/45">Structure YAML</p>
            <div class="space-y-2 text-sm text-base-content/70">
              <div><code class="rounded bg-base-200 px-1.5 py-0.5">dfesp:</code> — Identifiant et nom convivial</div>
              <div>
                <code class="rounded bg-base-200 px-1.5 py-0.5">esp32:</code> ou <code class="rounded bg-base-200 px-1.5 py-0.5">esp8266:</code> — Type de carte
              </div>
              <div><code class="rounded bg-base-200 px-1.5 py-0.5">wifi:</code> — SSID (le mot de passe n'est jamais stocké ici)</div>
              <div><code class="rounded bg-base-200 px-1.5 py-0.5">mqtt:</code> — Broker, topics de télémétrie et commandes</div>
              <div><code class="rounded bg-base-200 px-1.5 py-0.5">api:</code> — URL locale et token d'authentification</div>
              <div><code class="rounded bg-base-200 px-1.5 py-0.5">sensor:</code> — Liste des capteurs (dallas, i2c, etc.)</div>
              <div><code class="rounded bg-base-200 px-1.5 py-0.5">gpio:</code> — Mapping des broches</div>
            </div>
          </div>
          <div class="rounded-2xl border border-base-300/70 bg-base-100 p-3 text-xs text-base-content/55">
            <strong>Note :</strong> Appliquer met à jour la fiche (nom, URL locale, broker MQTT). Pour compiler un vrai firmware
            ESPHome depuis un YAML, utilisez « Flash USB » : le wizard génère, compile puis flashe.
          </div>
        </>
      ) : null}
    </div>
  );
}

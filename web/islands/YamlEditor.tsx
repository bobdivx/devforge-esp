/** @jsxImportSource preact */
import { Download, Upload, RefreshCw, Check, AlertCircle } from "lucide-preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { validateEsphomeYaml } from "../lib/esphome-yaml";
import { t } from "../i18n";

/**
 * Éditeur du YAML ESPHome (coloration, validation, import, téléchargement).
 * C'est le seul format de configuration d'un appareil : l'ancienne fiche YAML du firmware maison a disparu.
 */
interface YamlEditorProps {
  initialYaml: string;
  /** Conservé pour compatibilité : seul le mode ESPHome existe. */
  mode?: "esphome";
  /** Valeur contrôlée. */
  value?: string;
  onChange?: (yaml: string, errors: string[]) => void;
  /** Régénération (assistant). */
  onRegenerate?: () => string;
  onApply?: (yaml: string) => Promise<void>;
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

export function YamlEditor({
  initialYaml,
  value,
  onChange,
  onRegenerate,
  onApply,
  applyLabel = t("yamlEditor.apply"),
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
  const validate = (content: string) => validateEsphomeYaml(content);
  const errors = useMemo(() => validate(yaml), [yaml]);
  const highlighted = useMemo(() => `${highlightYaml(yaml)}\n`, [yaml]);

  useEffect(() => {
    if (!controlled) setInner(initialYaml);
  }, [initialYaml]);

  function update(content: string) {
    if (!controlled) setInner(content);
    onChange?.(content, validate(content));
  }

  function handleRegenerate() {
    const fresh = onRegenerate ? onRegenerate() : yaml;
    update(fresh);
    setMsg({ type: "success", text: t("yamlEditor.yaml_regenerated_from_wizard_choices") });
  }

  async function handleApply() {
    if (!onApply) return;
    if (errors.length) {
      setMsg({ type: "error", text: t("yamlEditor.validation_failed", { p0: errors.join(", ") }) });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await onApply(yaml);
      setMsg({ type: "success", text: t("yamlEditor.yaml_saved_device") });
    } catch (err) {
      setMsg({ type: "error", text: err instanceof Error ? err.message : t("yamlEditor.couldn_t_apply") });
    } finally {
      setBusy(false);
    }
  }

  function handleExport() {
    const blob = new Blob([yaml], { type: "text/yaml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName || "esphome.yaml";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMsg({ type: "success", text: t("yamlEditor.yaml_downloaded") });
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
        setMsg({ type: "success", text: t("yamlEditor.file_imported", { name: file.name }) });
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
        <h3 class="font-display text-lg font-bold">{title || t("yamlEditor.yaml_editor")}</h3>
        <p class="mt-1 text-sm text-base-content/65">
          {description ||
            t("yamlEditor.esphome_yaml_built_by_server")}
        </p>
      </div>

      <div class="flex flex-wrap gap-2">
        {onRegenerate ? (
          <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" onClick={handleRegenerate}>
            <RefreshCw size={16} aria-hidden="true" />
            {t("yamlEditor.regenerate")}
          </button>
        ) : null}
        <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" onClick={handleImport}>
          <Upload size={16} aria-hidden="true" />
          {t("yamlEditor.import")}
        </button>
        <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" onClick={handleExport}>
          <Download size={16} aria-hidden="true" />
          {t("yamlEditor.download_yaml")}
        </button>
        {onApply ? (
          <button
            class="btn btn-primary min-h-11 rounded-2xl"
            type="button"
            disabled={busy || errors.length > 0}
            onClick={() => void handleApply()}
          >
            {busy ? <span class="loading loading-spinner loading-sm" /> : <Check size={16} aria-hidden="true" />}
            {busy ? t("yamlEditor.saving") : applyLabel}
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
            <span class="font-semibold">{t("yamlEditor.validation_errors")}</span>
          </div>
          <ul class="ml-5 list-disc text-sm text-base-content/70">
            {errors.map((error, index) => (
              <li key={index}>{error}</li>
            ))}
          </ul>
        </div>
      ) : (
        <p class="text-xs text-success">{t("yamlEditor.valid_yaml_local_check_esphome")}</p>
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
            aria-label={t("yamlEditor.yaml_content")}
          />
        </div>
      </div>

    </div>
  );
}

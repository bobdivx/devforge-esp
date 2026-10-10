/** @jsxImportSource preact */
import { Download, Upload, RefreshCw, Check, AlertCircle } from "lucide-preact";
import { useState } from "preact/hooks";
import { fieldsFromYaml, manifestYaml, type YamlDevice } from "../lib/device-yaml";

interface YamlEditorProps {
  initialYaml: string;
  device: YamlDevice;
  onApply: (yaml: string, patches: Record<string, unknown>) => Promise<void>;
}

export function YamlEditor({ initialYaml, device, onApply }: YamlEditorProps) {
  const [yaml, setYaml] = useState(initialYaml);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [validation, setValidation] = useState<{ valid: boolean; errors: string[] } | null>(null);

  /**
   * Validation basique du YAML
   */
  function validateYaml(content: string): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    // Vérifications basiques
    if (!content.trim()) {
      errors.push("Le YAML ne peut pas être vide");
      return { valid: false, errors };
    }

    // Vérifier la présence des sections obligatoires
    const requiredSections = ["dfesp:", "wifi:", "mqtt:"];
    for (const section of requiredSections) {
      if (!content.includes(section)) {
        errors.push(`Section obligatoire manquante : ${section}`);
      }
    }

    // Vérifier les indentations (espaces uniquement)
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.match(/^\t/)) {
        errors.push(`Ligne ${i + 1} : utilisez des espaces, pas des tabulations`);
      }
    }

    // Vérifier les clés dupliquées au niveau racine
    const rootKeys = new Set<string>();
    for (const line of lines) {
      const match = line.match(/^([a-z_]+):/);
      if (match) {
        const key = match[1];
        if (rootKeys.has(key)) {
          errors.push(`Clé dupliquée au niveau racine : ${key}`);
        }
        rootKeys.add(key);
      }
    }

    return { valid: errors.length === 0, errors };
  }

  /**
   * Validation en temps réel
   */
  function handleYamlChange(content: string) {
    setYaml(content);
    const result = validateYaml(content);
    setValidation(result);
  }

  /**
   * Régénérer depuis la fiche actuelle
   */
  function handleRegenerate() {
    const fresh = manifestYaml(device);
    setYaml(fresh);
    setValidation(validateYaml(fresh));
    setMsg({ type: "success", text: "YAML régénéré depuis la fiche" });
  }

  /**
   * Appliquer le YAML
   */
  async function handleApply() {
    const result = validateYaml(yaml);
    if (!result.valid) {
      setMsg({ type: "error", text: `Validation échouée : ${result.errors.join(", ")}` });
      return;
    }

    setBusy(true);
    setMsg(null);

    try {
      const patches = fieldsFromYaml(yaml);
      await onApply(yaml, patches);
      setMsg({ type: "success", text: "YAML appliqué avec succès" });
    } catch (err) {
      setMsg({ type: "error", text: err instanceof Error ? err.message : "Erreur application" });
    } finally {
      setBusy(false);
    }
  }

  /**
   * Export fichier YAML
   */
  function handleExport() {
    const blob = new Blob([yaml], { type: "text/yaml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${device.deviceKey}.yaml`;
    a.click();
    URL.revokeObjectURL(url);
    setMsg({ type: "success", text: "YAML exporté" });
  }

  /**
   * Import fichier YAML
   */
  function handleImport() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".yaml,.yml";
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = (event) => {
        const content = event.target?.result as string;
        handleYamlChange(content);
        setMsg({ type: "success", text: `Fichier ${file.name} importé` });
      };
      reader.readAsText(file);
    };
    input.click();
  }

  return (
    <div class="flex flex-col gap-3">
      {/* En-tête */}
      <div class="surface p-4">
        <h3 class="font-display text-lg font-bold">Éditeur YAML</h3>
        <p class="mt-1 text-sm text-base-content/65">
          Format compatible ESPHome. La fiche unique définit la carte, le Wi-Fi, MQTT, les capteurs et le câblage.
        </p>
      </div>

      {/* Barre d'outils */}
      <div class="flex flex-wrap gap-2">
        <button
          class="btn btn-ghost min-h-11 rounded-2xl"
          type="button"
          onClick={handleRegenerate}
        >
          <RefreshCw size={16} aria-hidden="true" />
          Régénérer
        </button>
        <button
          class="btn btn-ghost min-h-11 rounded-2xl"
          type="button"
          onClick={handleImport}
        >
          <Upload size={16} aria-hidden="true" />
          Importer
        </button>
        <button
          class="btn btn-ghost min-h-11 rounded-2xl"
          type="button"
          onClick={handleExport}
        >
          <Download size={16} aria-hidden="true" />
          Exporter
        </button>
        <button
          class="btn btn-primary min-h-11 rounded-2xl"
          type="button"
          disabled={busy || (validation !== null && !validation.valid)}
          onClick={() => void handleApply()}
        >
          {busy ? (
            <span class="loading loading-spinner loading-sm" />
          ) : (
            <Check size={16} aria-hidden="true" />
          )}
          {busy ? "Application..." : "Appliquer"}
        </button>
      </div>

      {/* Messages */}
      {msg ? (
        <div
          class={`rounded-2xl border px-3 py-2 text-sm ${
            msg.type === "success"
              ? "border-success/30 bg-success/10 text-success"
              : "border-error/30 bg-error/10 text-error"
          }`}
        >
          {msg.text}
        </div>
      ) : null}

      {/* Validation */}
      {validation && !validation.valid ? (
        <div class="rounded-2xl border border-warning/30 bg-warning/10 p-3">
          <div class="mb-2 flex items-center gap-2 text-warning">
            <AlertCircle size={18} aria-hidden="true" />
            <span class="font-semibold">Erreurs de validation</span>
          </div>
          <ul class="ml-5 list-disc text-sm text-base-content/70">
            {validation.errors.map((error, index) => (
              <li key={index}>{error}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Éditeur */}
      <div class="surface p-3">
        <textarea
          class="textarea textarea-bordered min-h-96 w-full rounded-2xl font-mono text-sm leading-relaxed"
          style={{ tabSize: 2 }}
          value={yaml}
          onInput={(e) => handleYamlChange((e.currentTarget as HTMLTextAreaElement).value)}
          spellCheck={false}
        />
      </div>

      {/* Aide */}
      <div class="surface p-4">
        <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-base-content/45">
          Structure YAML
        </p>
        <div class="space-y-2 text-sm text-base-content/70">
          <div>
            <code class="rounded bg-base-200 px-1.5 py-0.5">dfesp:</code> — Identifiant et nom convivial
          </div>
          <div>
            <code class="rounded bg-base-200 px-1.5 py-0.5">esp32:</code> ou <code class="rounded bg-base-200 px-1.5 py-0.5">esp8266:</code> — Type de carte
          </div>
          <div>
            <code class="rounded bg-base-200 px-1.5 py-0.5">wifi:</code> — SSID (le mot de passe n'est jamais stocké ici)
          </div>
          <div>
            <code class="rounded bg-base-200 px-1.5 py-0.5">mqtt:</code> — Broker, topics de télémétrie et commandes
          </div>
          <div>
            <code class="rounded bg-base-200 px-1.5 py-0.5">api:</code> — URL locale et token d'authentification
          </div>
          <div>
            <code class="rounded bg-base-200 px-1.5 py-0.5">sensor:</code> — Liste des capteurs (dallas, i2c, etc.)
          </div>
          <div>
            <code class="rounded bg-base-200 px-1.5 py-0.5">gpio:</code> — Mapping des broches
          </div>
        </div>
      </div>

      {/* Avertissement */}
      <div class="rounded-2xl border border-base-300/70 bg-base-100 p-3 text-xs text-base-content/55">
        <strong>Note :</strong> Appliquer met à jour la fiche (nom, URL locale, broker MQTT). Le firmware n'est pas
        recompilé depuis ce YAML : le prochain flash USB embarque le jeton et les réglages actuels. Pour une vraie
        compatibilité ESPHome avec recompilation OTA, utilisez ESPHome officiel.
      </div>
    </div>
  );
}

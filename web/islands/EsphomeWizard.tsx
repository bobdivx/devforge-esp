/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { YamlEditor } from "./YamlEditor";
import { EsphomeBuildPanel } from "./EsphomeBuildPanel";
import { chipOfYaml, esphomeName, generateEsphomeYaml, validateEsphomeYaml } from "../lib/esphome-yaml";
import { useEsphomeBuild } from "../lib/use-esphome-build";

interface Device {
  id: string;
  slug: string;
  name: string;
  brand: string;
  chip: string;
  yaml_content: string | null;
}

interface Props {
  device: Device | null;
  onClose: () => void;
}

/** Remplace (ou ajoute) esphome → name: dans le YAML. */
function withEsphomeName(yaml: string, name: string): string {
  if (/^esphome:\s*\n[ ]+name:.*$/m.test(yaml)) {
    return yaml.replace(/^(esphome:\s*\n[ ]+name:\s*).*$/m, `$1${name}`);
  }
  if (/^esphome:\s*$/m.test(yaml)) return yaml.replace(/^esphome:\s*$/m, `esphome:\n  name: ${name}`);
  return `esphome:\n  name: ${name}\n\n${yaml}`;
}

/** Création depuis le catalogue : même parcours que /appareils/flash (YAML → compiler → flasher). */
export default function EsphomeWizard({ device, onClose }: Props) {
  const [step, setStep] = useState<"config" | "build">("config");
  const [yamlContent, setYamlContent] = useState("");
  const [deviceName, setDeviceName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const build = useEsphomeBuild();

  function baseYaml(dev: Device): string {
    return generateEsphomeYaml({
      name: dev.name,
      deviceKey: dev.name,
      board: dev.chip?.toLowerCase().includes("8266") ? "ESP8266" : "ESP32",
      componentIds: ["wifi"],
    });
  }

  useEffect(() => {
    if (!device) return;
    const name = esphomeName(device.name);
    setDeviceName(name);
    setYamlContent(device.yaml_content || baseYaml(device));
  }, [device]);

  function startCompile() {
    const errors = validateEsphomeYaml(yamlContent);
    if (errors.length) {
      setError(errors[0]);
      return;
    }
    setError(null);
    setStep("build");
    void build.start({ yamlContent, chip: chipOfYaml(yamlContent), deviceName });
  }

  if (!device) return null;

  return (
    <div class="modal modal-open">
      <div class="modal-box flex h-[90vh] max-w-6xl flex-col">
        <div class="mb-4 flex items-center justify-between">
          <div>
            <h3 class="text-2xl font-bold">Créer depuis {device.name}</h3>
            <p class="text-sm opacity-70">
              {device.brand} • {device.chip}
            </p>
          </div>
          <button class="btn btn-circle btn-ghost btn-sm" onClick={onClose} aria-label="Fermer">
            ✕
          </button>
        </div>

        <ul class="steps steps-horizontal mb-6 w-full">
          <li class="step step-primary">Configuration YAML</li>
          <li class={`step ${step === "build" ? "step-primary" : ""}`}>Compiler</li>
          <li class={`step ${build.status === "success" ? "step-primary" : ""}`}>Flasher</li>
        </ul>

        <div class="flex-1 overflow-y-auto">
          {step === "config" ? (
            <div class="space-y-4">
              <label class="form-control">
                <span class="label-text font-semibold">Nom ESPHome</span>
                <input
                  type="text"
                  class="input input-bordered"
                  value={deviceName}
                  onInput={(e) => {
                    const next = esphomeName((e.target as HTMLInputElement).value, "");
                    setDeviceName(next);
                    if (next) setYamlContent((prev) => withEsphomeName(prev, next));
                  }}
                  placeholder="mon-appareil"
                />
                <span class="label-text-alt mt-1">Minuscules, chiffres et tirets uniquement</span>
              </label>
              <YamlEditor
                mode="esphome"
                initialYaml={yamlContent}
                value={yamlContent}
                onChange={(next) => setYamlContent(next)}
                onRegenerate={() => withEsphomeName(baseYaml(device), deviceName || esphomeName(device.name))}
                fileName={`${deviceName || "esphome"}.yaml`}
              />
              {error ? (
                <div class="alert alert-error">
                  <span>{error}</span>
                </div>
              ) : null}
            </div>
          ) : (
            <EsphomeBuildPanel build={build} onCompile={startCompile} />
          )}
        </div>

        <div class="modal-action">
          {step === "config" ? (
            <>
              <button class="btn" onClick={onClose}>
                Annuler
              </button>
              <button class="btn btn-primary" onClick={startCompile}>
                Compiler
              </button>
            </>
          ) : (
            <>
              <button class="btn" onClick={() => setStep("config")} disabled={build.busy}>
                Modifier le YAML
              </button>
              <button class="btn" onClick={onClose}>
                Fermer
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

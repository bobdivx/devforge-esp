/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { YamlEditor } from "./YamlEditor";
import { EsphomeBuildPanel } from "./EsphomeBuildPanel";
import { chipOfYaml, esphomeName, generateEsphomeYaml, validateEsphomeYaml } from "../lib/esphome-yaml";
import { useEsphomeBuild } from "../lib/use-esphome-build";
import { t } from "../i18n";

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
    <section class="wizard-panel surface flex flex-col p-5 sm:p-6" aria-label={t("esphomeWizard.create_from_2", { name: device.name })}>
      <div>
        <div class="mb-4 flex items-center justify-between gap-3">
          <div>
            <h3 class="text-2xl font-bold">{t("esphomeWizard.create_from")} {device.name}</h3>
            <p class="text-sm opacity-70">
              {device.brand} • {device.chip}
            </p>
          </div>
          <button class="btn btn-ghost btn-sm rounded-xl" type="button" onClick={onClose}>
            {t("common.back_catalog")}
          </button>
        </div>

        <ul class="steps steps-horizontal mb-6 w-full">
          <li class="step step-primary">{t("common.yaml_configuration")}</li>
          <li class={`step ${step === "build" ? "step-primary" : ""}`}>{t("common.build")}</li>
          <li class={`step ${build.status === "success" ? "step-primary" : ""}`}>{t("common.flash")}</li>
        </ul>

        <div>
          {step === "config" ? (
            <div class="space-y-4">
              <label class="form-control">
                <span class="label-text font-semibold">{t("esphomeWizard.esphome_name")}</span>
                <input
                  type="text"
                  class="input input-bordered"
                  value={deviceName}
                  onInput={(e) => {
                    const next = esphomeName((e.target as HTMLInputElement).value, "");
                    setDeviceName(next);
                    if (next) setYamlContent((prev) => withEsphomeName(prev, next));
                  }}
                  placeholder={t("esphomeWizard.my_device")}
                />
                <span class="label-text-alt mt-1">{t("esphomeWizard.lowercase_letters_digits_hyphens_only")}</span>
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
            <EsphomeBuildPanel build={build} onCompile={startCompile} deviceName={device.name} defaultErase />
          )}
        </div>

        <div class="mt-6 flex flex-wrap justify-end gap-2">
          {step === "config" ? (
            <>
              <button class="btn" onClick={onClose}>
                {t("common.cancel")}
              </button>
              <button class="btn btn-primary" onClick={startCompile}>
                {t("common.build")}
              </button>
            </>
          ) : (
            <>
              <button class="btn" onClick={() => setStep("config")} disabled={build.busy}>
                {t("common.edit_yaml")}
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

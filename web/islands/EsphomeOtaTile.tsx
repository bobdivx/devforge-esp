/** @jsxImportSource preact */
/**
 * Onglet Flash d'un appareil ESPHome : « Mettre à jour sans fil (OTA) » en un geste
 * (compilation sur le serveur puis envoi à la carte). IP enregistrée, sinon celle de l'API native en direct.
 * Matelas365 : si le modèle a évolué, le YAML régénéré (nom, puce, adresse, réglages de sécurité gardés)
 * est enregistré comme nouvelle version avant la compilation.
 */
import { useEffect, useMemo, useState } from "preact/hooks";
import { Radio } from "lucide-preact";
import { apiJson } from "../lib/spaces";
import { refreshMatelas365Yaml } from "../lib/matelas365-yaml";
import { useCompileAndOta, type OtaDevice } from "../lib/use-compile-ota";
import { OtaProgress } from "./OtaRunner";
import { t } from "../i18n";

interface Props {
  device: OtaDevice;
  yaml: string;
  /** Carte joignable par l'API native (statut « prêt »). */
  online: boolean;
  /** Version ESPHome du firmware en place (API native), si connue. */
  boardVersion?: string | null;
  onSaved: () => Promise<void> | void;
}

export function EsphomeOtaTile({ device, yaml, online, boardVersion, onSaved }: Props) {
  const ota = useCompileAndOta(device);
  const [serverVersion, setServerVersion] = useState<string | null>(null);
  const [error, setError] = useState("");
  const refreshed = useMemo(() => refreshMatelas365Yaml(yaml), [yaml]);
  const newModel = refreshed != null && refreshed !== yaml;

  useEffect(() => {
    void fetch("/api/health")
      .then((r) => r.json())
      .then((h: { compiler?: { esphomeVersion?: string | null } }) => setServerVersion(h?.compiler?.esphomeVersion || null))
      .catch(() => undefined);
  }, []);

  async function start() {
    setError("");
    let target = yaml;
    if (newModel && refreshed) {
      try {
        await apiJson(`/api/devices/${encodeURIComponent(device.id)}/yaml`, {
          method: "PUT",
          body: JSON.stringify({ yaml: refreshed, source: "update", note: t("esphomeOta.model_note") }),
        });
        target = refreshed;
        await onSaved();
      } catch (err) {
        setError(err instanceof Error ? err.message : t("common.couldn_t_save"));
        return;
      }
    }
    await ota.run(target);
  }

  const versions = [boardVersion ? t("esphomeOta.board_version", { v: boardVersion }) : null, serverVersion ? t("esphomeOta.server_version", { v: serverVersion }) : null].filter(Boolean).join(" · ");
  return (
    <div class="surface flex min-w-0 flex-col gap-3 border border-primary/30 p-4" data-testid="esphome-ota-tile">
      <div class="flex min-w-0 items-start gap-3">
        <span class="record-tile-icon shrink-0">
          <Radio size={18} aria-hidden="true" />
        </span>
        <div class="flex min-w-0 flex-col gap-1">
          <p class="font-semibold">{t("esphomeOta.title")}</p>
          <p class="text-sm text-base-content/70">{t("esphomeOta.detail")}</p>
          <p class="text-xs text-base-content/60">
            {device.ip ? t("esphomeOta.ip", { ip: device.ip }) : t("esphomeOta.no_ip")}
            {versions ? ` · ${versions}` : ""}
          </p>
        </div>
      </div>
      {newModel ? (
        <p class="rounded-xl bg-info/10 p-3 text-sm" data-testid="esphome-ota-new-model">
          {t("esphomeOta.new_model")}
        </p>
      ) : null}
      {!online && device.ip ? <p class="text-sm text-warning">{t("esphomeOta.offline")}</p> : null}
      <button
        class="btn btn-primary min-h-12 w-full rounded-2xl sm:w-fit"
        type="button"
        disabled={!device.ip || ota.busy}
        onClick={() => void start()}
        data-testid="esphome-ota-run"
      >
        <Radio size={18} aria-hidden="true" />
        {ota.busy ? t("yamlUpdateBanner.progress") : t("esphomeOta.run")}
      </button>
      {error ? <p class="text-sm text-error">{error}</p> : null}
      <OtaProgress phase={ota.phase} progress={ota.progress} message={ota.message} error={ota.error} logs={ota.logs} />
    </div>
  );
}

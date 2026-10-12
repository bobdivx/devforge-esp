/** @jsxImportSource preact */
/**
 * « Migrer vers ESPHome » pour un appareil sous firmware maison (dfesp) : le YAML de l'appareil
 * (déjà dérivé de ses métadonnées / firmware), compilation serveur, puis flash USB (recommandé)
 * ou OTA lancée par le firmware maison lui-même. Rien n'est retiré tant que la migration
 * n'est pas confirmée : l'appareil reste sur le chemin MQTT jusque-là.
 */
import { useEffect, useState } from "preact/hooks";
import { ArrowRight, Check, Radio } from "lucide-preact";
import { apiJson } from "../lib/spaces";
import { useEsphomeBuild } from "../lib/use-esphome-build";
import { esphomeName, validateEsphomeYaml } from "../lib/esphome-yaml";
import { parseEsphomeYaml } from "../lib/esphome-model";
import { EsphomeBuildPanel } from "./EsphomeBuildPanel";
import { t } from "../i18n";

interface WifiNet {
  id: string;
  ssid: string;
  priority: number;
}

export function MigrateToEsphome({
  device,
  onMigrated,
  onEditYaml,
}: {
  device: { id: string; name?: string; deviceKey: string; chip: string; esphomeYaml?: string; yamlVersion?: number | null; ip?: string | null; wifiId?: string | null };
  onMigrated: () => void;
  onEditYaml: () => void;
}) {
  const build = useEsphomeBuild();
  const yaml = device.esphomeYaml || "";
  const errors = yaml ? validateEsphomeYaml(yaml) : [t("migrateToEsphome.no_yaml_device")];
  const model = yaml ? parseEsphomeYaml(yaml) : null;
  const [nets, setNets] = useState<WifiNet[]>([]);
  const [wifiId, setWifiId] = useState(device.wifiId || "");
  const [netError, setNetError] = useState("");
  const [ota, setOta] = useState<{ busy: boolean; msg: string; err: string }>({ busy: false, msg: "", err: "" });
  const [done, setDone] = useState("");

  useEffect(() => {
    apiJson<WifiNet[]>("/api/wifi-networks")
      .then((list) => {
        setNets(list);
        if (!wifiId && list[0]) setWifiId(list[0].id);
      })
      .catch((e) => setNetError(e instanceof Error ? e.message : t("migrateToEsphome.wi_fi_networks_unavailable")));
  }, []);

  async function compile() {
    await build.start({
      yamlContent: yaml,
      chip: /8266/.test(device.chip) ? "esp8266" : "esp32",
      deviceId: device.id,
      deviceName: model?.name || esphomeName(device.deviceKey),
      wifiId: wifiId || null,
    });
  }

  async function confirm(mode: "usb" | "ota", reload = false) {
    await apiJson(`/api/devices/${encodeURIComponent(device.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ meta: { firmware: "esphome", migratedToEsphome: new Date().toISOString(), wifiId: wifiId || undefined } }),
    });
    setDone(mode === "usb" ? t("migrateToEsphome.esphome_firmware_flashed_over_usb") : t("migrateToEsphome.migration_confirmed"));
    // Flash depuis le panneau : il affiche la fin (en ligne, Ouvrir le Live) ; recharger la fiche le démonterait.
    if (reload) onMigrated();
  }

  async function legacyOta() {
    if (!build.jobId) return;
    setOta({ busy: true, msg: t("migrateToEsphome.command_sent_home_made_firmware"), err: "" });
    try {
      await apiJson(`/api/devices/${encodeURIComponent(device.id)}/migrate/ota`, {
        method: "POST",
        body: JSON.stringify({ jobId: build.jobId, origin: window.location.origin }),
      });
      setOta({
        busy: false,
        msg: t("migrateToEsphome.board_downloads_esphome_firmware_link"),
        err: "",
      });
    } catch (e) {
      setOta({ busy: false, msg: "", err: e instanceof Error ? e.message : t("migrateToEsphome.ota_command_refused") });
    }
  }

  const ready = build.status === "success" && Boolean(build.jobId);
  return (
    <section class="surface flex flex-col gap-4 p-4" data-testid="migrate-esphome">
      <div>
        <p class="page-kicker">{t("common.migrate_esphome")}</p>
        <h3 class="font-display text-xl font-bold">{t("migrateToEsphome.move_device_esphome")}</h3>
        <p class="mt-1 text-sm text-base-content/65">
          {t("migrateToEsphome.device_runs_home_made_firmware")}
        </p>
      </div>

      <ol class="flex flex-col gap-3">
        <li class="rounded-2xl border border-base-300 p-3">
          <p class="font-semibold">{t("migrateToEsphome.1_device_yaml")}{device.yamlVersion ? ` (version ${device.yamlVersion})` : ""}</p>
          {model ? (
            <p class="text-sm text-base-content/70">
              {t("migrateToEsphome.text", { p0: model.name || "—", p1: model.variant || model.platform, length: model.components.length, p3: model.components.length > 1 ? "s" : "", p4: model.buses.length ? ` · ${model.buses.map((b) => b.kind.toUpperCase()).join(", ")}` : "" })}
            </p>
          ) : null}
          {errors.length ? <p class="text-sm text-error">{errors[0]}</p> : <p class="text-sm text-success">{t("migrateToEsphome.valid_yaml")}</p>}
          <button class="btn btn-ghost btn-sm mt-1 rounded-xl" type="button" onClick={onEditYaml}>
            {t("migrateToEsphome.check_edit_yaml")} <ArrowRight size={14} aria-hidden="true" />
          </button>
        </li>
        <li class="rounded-2xl border border-base-300 p-3">
          <p class="font-semibold">2 · Wi‑Fi</p>
          {netError ? <p class="text-sm text-error">{netError}</p> : null}
          <select class="select select-bordered select-sm mt-1 rounded-xl" value={wifiId} onChange={(e) => setWifiId((e.currentTarget as HTMLSelectElement).value)} aria-label={t("migrateToEsphome.wi_fi_network")}>
            {nets.map((n) => (
              <option key={n.id} value={n.id}>
                {n.ssid}
              </option>
            ))}
            {!nets.length ? <option value="">{t("migrateToEsphome.no_saved_networks_admin_wi")}</option> : null}
          </select>
        </li>
        <li class="rounded-2xl border border-base-300 p-3">
          <p class="mb-2 font-semibold">{t("migrateToEsphome.3_build_then_flash")}</p>
          <EsphomeBuildPanel
            build={build}
            onCompile={() => void compile()}
            compileLabel={t("migrateToEsphome.build_yaml")}
            deviceName={device.name || device.deviceKey}
            defaultErase
            onFlashed={(mode) => void confirm(mode)}
            otaSlot={
              <div class={`record-tile ${ready ? "" : "opacity-60"}`}>
                <div class="record-tile-body">
                  <div class="record-tile-head">
                    <span class="record-tile-icon">
                      <Radio size={18} aria-hidden="true" />
                    </span>
                    <div class="record-tile-meta">
                      <span class="record-tile-title">{t("migrateToEsphome.ota_from_home_made_firmware")}</span>
                      <span class="record-tile-hint">{t("migrateToEsphome.experimental_over_mqtt")}{device.ip ? ` · ${device.ip}` : ""}</span>
                    </div>
                  </div>
                  <p class="text-sm text-base-content/70">
                    {t("migrateToEsphome.no_cable_board_downloads_binary")}
                  </p>
                  {ota.msg ? <p class="text-xs text-base-content/70">{ota.msg}</p> : null}
                  {ota.err ? <p class="text-xs text-error">{ota.err}</p> : null}
                </div>
                <button class={`quick-btn ${ready ? "quick-btn-primary" : "quick-btn-ghost"}`} type="button" disabled={!ready || ota.busy} onClick={() => void legacyOta()}>
                  {ota.busy ? t("migrateToEsphome.sending") : t("common.send_over_ota")}
                </button>
              </div>
            }
          />
        </li>
      </ol>
      {ota.msg && !done ? (
        <button class="btn btn-primary min-h-11 w-fit rounded-2xl" type="button" onClick={() => void confirm("ota", true)}>
          <Check size={16} aria-hidden="true" /> {t("migrateToEsphome.board_rebooted_under_esphome")}
        </button>
      ) : null}
      {done ? <p class="text-sm text-success">{done}</p> : null}
    </section>
  );
}

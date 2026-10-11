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
  const errors = yaml ? validateEsphomeYaml(yaml) : ["Aucun YAML pour cet appareil."];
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
      .catch((e) => setNetError(e instanceof Error ? e.message : "Réseaux Wi‑Fi indisponibles."));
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
    setDone(mode === "usb" ? "Firmware ESPHome flashé par USB." : "Migration confirmée.");
    // Flash depuis le panneau : il affiche la fin (en ligne, Ouvrir le Live) ; recharger la fiche le démonterait.
    if (reload) onMigrated();
  }

  async function legacyOta() {
    if (!build.jobId) return;
    setOta({ busy: true, msg: "Ordre envoyé au firmware maison…", err: "" });
    try {
      await apiJson(`/api/devices/${encodeURIComponent(device.id)}/migrate/ota`, {
        method: "POST",
        body: JSON.stringify({ jobId: build.jobId, origin: window.location.origin }),
      });
      setOta({
        busy: false,
        msg: "La carte télécharge le firmware ESPHome (lien valable 15 min) puis redémarre. Dans une minute, confirmez ci-dessous : l’onglet Live passera par l’API native.",
        err: "",
      });
    } catch (e) {
      setOta({ busy: false, msg: "", err: e instanceof Error ? e.message : "Ordre OTA refusé." });
    }
  }

  const ready = build.status === "success" && Boolean(build.jobId);
  return (
    <section class="surface flex flex-col gap-4 p-4" data-testid="migrate-esphome">
      <div>
        <p class="page-kicker">Migrer vers ESPHome</p>
        <h3 class="font-display text-xl font-bold">Passer cet appareil sous ESPHome</h3>
        <p class="mt-1 text-sm text-base-content/65">
          L’appareil tourne avec le firmware maison (MQTT). Sous ESPHome, le Live, les Données, les Logs et les Réglages
          sont générés depuis ses entités par l’API native, et le schéma suit le YAML. Tant que la migration n’est pas
          confirmée, rien ne change pour lui.
        </p>
      </div>

      <ol class="flex flex-col gap-3">
        <li class="rounded-2xl border border-base-300 p-3">
          <p class="font-semibold">1 · YAML de l’appareil{device.yamlVersion ? ` (version ${device.yamlVersion})` : ""}</p>
          {model ? (
            <p class="text-sm text-base-content/70">
              {model.name || "—"} · {model.variant || model.platform} · {model.components.length} composant{model.components.length > 1 ? "s" : ""}
              {model.buses.length ? ` · ${model.buses.map((b) => b.kind.toUpperCase()).join(", ")}` : ""}
            </p>
          ) : null}
          {errors.length ? <p class="text-sm text-error">{errors[0]}</p> : <p class="text-sm text-success">YAML valide.</p>}
          <button class="btn btn-ghost btn-sm mt-1 rounded-xl" type="button" onClick={onEditYaml}>
            Vérifier ou modifier le YAML <ArrowRight size={14} aria-hidden="true" />
          </button>
        </li>
        <li class="rounded-2xl border border-base-300 p-3">
          <p class="font-semibold">2 · Wi‑Fi</p>
          {netError ? <p class="text-sm text-error">{netError}</p> : null}
          <select class="select select-bordered select-sm mt-1 rounded-xl" value={wifiId} onChange={(e) => setWifiId((e.currentTarget as HTMLSelectElement).value)} aria-label="Réseau Wi‑Fi">
            {nets.map((n) => (
              <option key={n.id} value={n.id}>
                {n.ssid}
              </option>
            ))}
            {!nets.length ? <option value="">Aucun réseau enregistré (Admin → Wi‑Fi)</option> : null}
          </select>
        </li>
        <li class="rounded-2xl border border-base-300 p-3">
          <p class="mb-2 font-semibold">3 · Compiler puis flasher</p>
          <EsphomeBuildPanel
            build={build}
            onCompile={() => void compile()}
            compileLabel="Compiler le YAML"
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
                      <span class="record-tile-title">OTA depuis le firmware maison</span>
                      <span class="record-tile-hint">Expérimental · par MQTT{device.ip ? ` · ${device.ip}` : ""}</span>
                    </div>
                  </div>
                  <p class="text-sm text-base-content/70">
                    Sans câble : la carte télécharge elle-même le binaire. Si elle ne redémarre pas sous ESPHome, flashez par USB.
                  </p>
                  {ota.msg ? <p class="text-xs text-base-content/70">{ota.msg}</p> : null}
                  {ota.err ? <p class="text-xs text-error">{ota.err}</p> : null}
                </div>
                <button class={`quick-btn ${ready ? "quick-btn-primary" : "quick-btn-ghost"}`} type="button" disabled={!ready || ota.busy} onClick={() => void legacyOta()}>
                  {ota.busy ? "Envoi…" : "Envoyer en OTA"}
                </button>
              </div>
            }
          />
        </li>
      </ol>
      {ota.msg && !done ? (
        <button class="btn btn-primary min-h-11 w-fit rounded-2xl" type="button" onClick={() => void confirm("ota", true)}>
          <Check size={16} aria-hidden="true" /> La carte a redémarré sous ESPHome
        </button>
      ) : null}
      {done ? <p class="text-sm text-success">{done}</p> : null}
    </section>
  );
}

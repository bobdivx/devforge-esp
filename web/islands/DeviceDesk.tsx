/** @jsxImportSource preact */
import { Activity, Radio, RefreshCw, Power, Trash2 } from "lucide-preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { fieldsFromYaml, manifestYaml } from "../lib/device-yaml";
import { DEVICE_PROFILES, pinLabel, profileBlurb, type BoardKind } from "../lib/esp-wiring";
import { apiJson } from "../lib/spaces";
import { probeUsbDevice } from "../lib/esp32-flash";
import { RadarMap, pointsFromTelemetry } from "./RadarMap";
import { Banner, Loading, Locked, useGuard } from "./Spaces";
import { LiveDesk } from "./LiveDesk";
import { YamlEditor } from "./YamlEditor";
import { ComponentWiringSchema } from "./ComponentGuide";

interface DeskItem {
  at: string;
  kind: string;
  key: string;
  value: string | null;
  unit: string | null;
  tags?: Record<string, unknown> | null;
}

interface BusNode {
  bus: string;
  address: string;
  label: string;
}

interface Project {
  id: string;
  name: string;
  stage?: string;
}

interface Desk {
  id: string;
  deviceKey: string;
  name: string;
  projectId: string | null;
  chip: string;
  fwVersion: string;
  profile: string;
  online: boolean;
  alerting: boolean;
  lastSeenAt: string | null;
  topic: string;
  cmdTopic: string;
  latestFirmware: string;
  items: DeskItem[];
  bus: BusNode[];
  mqttHost: string | null;
  gpioMap: Record<string, unknown> | null;
  wifi: { ssid?: string } | null;
  yaml: string;
  notes: string;
  localUrl: string;
  deviceToken: string;
}

type Tab = "live" | "donnees" | "plan" | "logs" | "reglages" | "schema" | "yaml" | "flash";

const TABS: { id: Tab; label: string }[] = [
  { id: "live", label: "Live" },
  { id: "donnees", label: "Données" },
  { id: "plan", label: "Banc" },
  { id: "logs", label: "Logs" },
  { id: "reglages", label: "Réglages" },
  { id: "schema", label: "Schéma" },
  { id: "yaml", label: "YAML" },
  { id: "flash", label: "Flash" },
];

function profileLabel(id: string): string {
  return DEVICE_PROFILES.find((item) => item.id === id)?.title ?? id;
}

function boardOf(chip: string): BoardKind {
  return chip.toLowerCase().includes("8266") ? "ESP8266" : "ESP32";
}

function deduceComponentIds(profile: string, bus: BusNode[]): string[] {
  const ids = new Set<string>(["wifi", "mqtt"]);
  
  if (profile === "temperature" || bus.some(n => n.bus === "dallas")) {
    ids.add("ds18b20");
    ids.add("onewire_bus");
  }
  if (profile === "multi_sensor" || profile === "climate") {
    ids.add("bme280");
    ids.add("i2c_bus");
  }
  if (profile === "air") {
    ids.add("scd40");
    ids.add("i2c_bus");
  }
  if (profile === "actuator") {
    ids.add("relay");
  }
  if (profile === "radar" || profile === "radar2450") {
    if (profile === "radar2450") ids.add("hlk_ld2450");
    else ids.add("hlk_ld2451");
    ids.add("uart_bus");
  }
  
  return Array.from(ids);
}

const RESERVED = new Set(["flash", "composants", "nouveau", "fiche"]);

function browserLocation(): Location | null {
  const loc = (globalThis as { location?: Location }).location;
  return loc && typeof loc.pathname === "string" ? loc : null;
}

function resolveDeviceId(deviceId: string): string {
  if (deviceId) return deviceId;
  const loc = browserLocation();
  if (!loc) return "";
  const parts = loc.pathname.split("/").filter(Boolean);
  if ((parts[0] === "flotte" || parts[0] === "appareils") && parts[1] && !RESERVED.has(parts[1])) return decodeURIComponent(parts[1]);
  return new URLSearchParams(loc.search).get("id") || "";
}

function initialTab(): Tab {
  const loc = browserLocation();
  const value = (loc ? new URLSearchParams(loc.search).get("onglet") : "") || "live";
  return TABS.some((item) => item.id === value) ? (value as Tab) : "live";
}

function relativeSeen(value: string | null): string {
  if (!value) return "Jamais vu";
  const ms = Date.now() - Date.parse(value);
  if (!Number.isFinite(ms) || ms < 0) return "Vu récemment";
  if (ms < 60_000) return "À l’instant";
  if (ms < 3_600_000) return `Il y a ${Math.floor(ms / 60_000)} min`;
  if (ms < 86_400_000) return `Il y a ${Math.floor(ms / 3_600_000)} h`;
  return `Il y a ${Math.floor(ms / 86_400_000)} j`;
}

function SparkCanvas({ values }: { values: number[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || values.length < 2) return;
    let chart: { destroy: () => void } | null = null;
    let cancelled = false;
    void import("chart.js/auto").then(({ default: Chart }) => {
      if (cancelled || !canvasRef.current) return;
      chart = new Chart(canvasRef.current, {
        type: "line",
        data: {
          labels: values.map((_, i) => String(i)),
          datasets: [
            {
              data: values,
              borderColor: "#0d6e63",
              backgroundColor: "rgba(13, 110, 99, 0.12)",
              fill: true,
              tension: 0.35,
              pointRadius: 0,
              borderWidth: 2,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: { x: { display: false }, y: { display: false } },
        },
      });
    });
    return () => {
      cancelled = true;
      chart?.destroy();
    };
  }, [values]);
  if (values.length < 2) return <p class="text-sm text-base-content/55">Pas assez de mesures pour une courbe.</p>;
  return <canvas ref={canvasRef} class="h-40 w-full" aria-hidden="true" />;
}

function stubYaml(desk: Desk): string {
  return manifestYaml(desk);
}

export function DeviceDesk({ deviceId }: { deviceId: string }) {
  const id = resolveDeviceId(deviceId);
  const guard = useGuard("flotte");
  const [tab, setTab] = useState<Tab>(initialTab);
  const [desk, setDesk] = useState<Desk | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [yaml, setYaml] = useState("");
  const [name, setName] = useState("");
  const [localUrl, setLocalUrl] = useState("");

  async function load() {
    const next = await apiJson<Desk>(`/api/devices/${encodeURIComponent(id)}/desk`);
    setDesk(next);
    setName(next.name);
    setLocalUrl(next.localUrl || "");
    setYaml(next.yaml || stubYaml(next));
  }

  useEffect(() => {
    if (guard.loading || guard.denied) return;
    if (!id) {
      setError("Appareil introuvable.");
      return;
    }
    let stopped = false;
    void load()
      .catch((err) => {
        if (!stopped) setError(err instanceof Error ? err.message : "Appareil introuvable.");
      });
    void apiJson<Project[]>("/api/projects")
      .then((list) => {
        if (!stopped) setProjects(list);
      })
      .catch(() => undefined);
    const timer = window.setInterval(() => {
      void load().catch(() => undefined);
    }, 8000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [guard.loading, guard.denied, id]);

  function openTab(next: Tab) {
    setTab(next);
    const loc = browserLocation();
    if (!loc) return;
    const url = new URL(loc.href);
    url.searchParams.set("onglet", next);
    history.replaceState(null, "", url);
  }

  const spark = useMemo(() => {
    return (desk?.items || [])
      .map((row) => Number(row.value))
      .filter((value) => Number.isFinite(value))
      .reverse();
  }, [desk?.items]);

  async function runCmd(cmd: string, extra: Record<string, unknown> = {}) {
    if (!desk) return;
    setBusy(cmd);
    setMsg(null);
    try {
      await apiJson(`/api/devices/${encodeURIComponent(desk.id)}/cmd`, {
        method: "POST",
        body: JSON.stringify({ cmd, ...extra }),
      });
      setMsg(`Commande ${cmd} envoyée, avec le jeton appareil.`);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Commande refusée.");
    } finally {
      setBusy("");
    }
  }

  async function testUsb() {
    setBusy("usb");
    setMsg(null);
    try {
      setMsg(await probeUsbDevice());
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Test USB impossible.");
    } finally {
      setBusy("");
    }
  }

  async function runOta() {
    if (!desk) return;
    setBusy("ota");
    setMsg(null);
    try {
      const loc = browserLocation();
      const result = await apiJson<{ warning?: string | null }>(`/api/admin/devices/${encodeURIComponent(desk.id)}/ota`, {
        method: "POST",
        body: JSON.stringify({ origin: loc?.origin || "", chip: desk.chip }),
      });
      setMsg(result.warning || "OTA demandé.");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "OTA réservé à l’admin, ou carte hors ligne.");
    } finally {
      setBusy("");
    }
  }

  async function saveSettings(patch: Record<string, unknown>, label: string) {
    if (!desk) return;
    setBusy("save");
    setMsg(null);
    try {
      await apiJson(`/api/devices/${encodeURIComponent(desk.id)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      setMsg(label);
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Enregistrement impossible.");
    } finally {
      setBusy("");
    }
  }

  async function remove() {
    if (!desk) return;
    if (!confirm(`Supprimer ${desk.name} ?`)) return;
    setBusy("delete");
    try {
      await apiJson(`/api/devices/${encodeURIComponent(desk.id)}`, { method: "DELETE" });
      browserLocation()?.assign("/appareils");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Suppression impossible.");
      setBusy("");
    }
  }

  if (guard.loading) return <Loading label="Ouverture de l’appareil…" />;
  if (guard.denied) return <Locked space="flotte" />;
  if (!desk && !error) return <Loading label="Lecture de la fiche…" />;

  const board = boardOf(desk?.chip || "");

  return (
    <div class="flex flex-col gap-4">
      <Banner message={error} />
      <div class="flex flex-wrap items-center justify-between gap-3">
        <a class="text-sm text-primary" href="/appareils">
          ← Appareils
        </a>
        {desk ? (
          <div class="flex flex-wrap gap-2">
            <span class={`status-pill ${desk.online ? "status-pill-ok" : "status-pill-bad"}`}>
              {desk.online ? "En ligne" : "Hors ligne"}
            </span>
            <span class="status-pill status-pill-neutral">{relativeSeen(desk.lastSeenAt)}</span>
          </div>
        ) : null}
      </div>
      {desk ? (
        <div>
          <h2 class="font-display text-2xl font-bold">{desk.name}</h2>
          <p class="text-sm text-base-content/60">
            {desk.deviceKey} · {profileLabel(desk.profile)} · firmware {desk.fwVersion || "—"}
          </p>
        </div>
      ) : null}

      <div class="flex gap-1 overflow-x-auto" role="tablist">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            class={`shrink-0 rounded-xl px-3 py-2 text-sm font-medium ${tab === item.id ? "bg-teal-soft text-teal" : "text-base-content/65"}`}
            onClick={() => openTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {msg ? <p class="text-sm text-base-content/70">{msg}</p> : null}

      {desk && tab === "live" ? (
        <LiveDesk deviceId={desk.id} localUrl={desk.localUrl} deviceToken={desk.deviceToken} />
      ) : null}

      {desk && tab === "donnees" ? (
        <div class="flex flex-col gap-3">
          <div class="surface p-4">
            <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-base-content/45">Mesures</p>
            <SparkCanvas values={spark} />
          </div>
          <div class="grid gap-2 sm:grid-cols-2">
            {desk.items
              .filter((row) => row.kind !== "event")
              .slice(0, 12)
              .map((row, index) => (
                <div key={`${row.at}-${row.key}-${index}`} class="surface flex items-center justify-between gap-3 p-3">
                  <span class="flex items-center gap-2 text-sm">
                    <Activity size={16} aria-hidden="true" />
                    {row.key}
                  </span>
                  <span class="font-display font-bold">
                    {row.value == null ? "—" : `${row.value}${row.unit ? ` ${row.unit}` : ""}`}
                  </span>
                </div>
              ))}
          </div>
          {desk.items.length === 0 ? <p class="text-sm text-base-content/55">Aucune mesure MQTT pour l’instant.</p> : null}
          <div class="flex flex-wrap gap-2">
            <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runCmd("ping")}>
              <Radio size={16} aria-hidden="true" /> {busy === "ping" ? "…" : "Ping"}
            </button>
            <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runCmd("reboot")}>
              <Power size={16} aria-hidden="true" /> {busy === "reboot" ? "…" : "Reboot"}
            </button>
            <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void testUsb()}>
              {busy === "usb" ? "Lecture USB…" : "Tester en USB"}
            </button>
          </div>
        </div>
      ) : null}

      {desk && tab === "plan" ? (
        <div class="flex flex-col gap-3">
          <section class="surface p-4">
            <p class="page-kicker">Banc d’essai</p>
            <h3 class="font-display text-xl font-bold">Tester {profileLabel(desk.profile)}</h3>
            <p class="mt-1 text-sm text-base-content/65">
              Les boutons publient sur {desk.cmdTopic}. La carte n’accepte la commande que si son jeton flashé correspond.
            </p>
            <div class="mt-3 flex flex-wrap gap-2">
              <button class="btn btn-primary min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runCmd("ping")}>Ping</button>
              <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runCmd("read")}>Lire maintenant</button>
              <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runCmd("reboot")}>Reboot</button>
              {desk.profile === "actuator" ? (
                <>
                  <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runCmd("on")}>Sortie ON</button>
                  <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runCmd("off")}>Sortie OFF</button>
                </>
              ) : null}
            </div>
          </section>
          <div class="grid gap-2 sm:grid-cols-2">
            {desk.items.filter((row) => row.kind !== "event").slice(0, 6).map((row, index) => (
              <div key={`${row.at}-${row.key}-${index}`} class="surface flex items-center justify-between gap-3 p-3">
                <span class="text-sm">{row.key}</span>
                <span class="font-display font-bold">{row.value == null ? "—" : `${row.value}${row.unit ? ` ${row.unit}` : ""}`}</span>
              </div>
            ))}
          </div>
          {desk.items.length === 0 ? <p class="text-sm text-base-content/55">Aucune mesure à afficher. Un ping ou une lecture remplira le banc.</p> : null}
          {desk.profile === "radar" || desk.profile === "radar2450" ? <RadarMap points={pointsFromTelemetry(desk.items)} /> : null}
          {desk.profile === "radar" ? (
            <section class="surface p-4">
              <p class="page-kicker">Configuration LD2451</p>
              <h3 class="font-display text-xl font-bold">Profil de détection</h3>
              <p class="mt-1 text-sm text-base-content/65">Réappliquer le profil présence humaine (portée 10m, 2 directions, vitesse min 0).</p>
              <div class="mt-3">
                <button class="btn btn-primary min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runCmd("radarconfig", { profile: "human_presence" })}>
                  Appliquer le profil
                </button>
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {desk && tab === "logs" ? (
        <div class="surface overflow-x-auto p-3">
          <table class="w-full text-left text-sm">
            <thead class="text-xs uppercase text-base-content/45">
              <tr>
                <th class="px-2 py-2">Quand</th>
                <th class="px-2 py-2">Type</th>
                <th class="px-2 py-2">Clé</th>
                <th class="px-2 py-2">Valeur</th>
              </tr>
            </thead>
            <tbody>
              {desk.items.map((row, index) => (
                <tr key={`${row.at}-${index}`} class="border-t border-base-300/70">
                  <td class="px-2 py-2 whitespace-nowrap">{new Date(row.at).toLocaleString("fr-FR")}</td>
                  <td class="px-2 py-2">{row.kind}</td>
                  <td class="px-2 py-2">{row.key}</td>
                  <td class="px-2 py-2">{row.value == null ? "—" : `${row.value}${row.unit ? ` ${row.unit}` : ""}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {desk.items.length === 0 ? <p class="p-2 text-sm text-base-content/55">Journal vide.</p> : null}
        </div>
      ) : null}

      {desk && tab === "reglages" ? (
        <div class="surface flex flex-col gap-3 p-4">
          <label class="flex flex-col gap-1 text-sm">
            Nom
            <input class="input input-bordered min-h-11 rounded-2xl" value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
          </label>
          <button class="btn btn-primary min-h-11 w-fit rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void saveSettings({ name }, "Nom enregistré.")}>
            Enregistrer le nom
          </button>
          <label class="flex flex-col gap-1 text-sm">
            Espace
            <select
              class="select select-bordered min-h-11 rounded-2xl"
              value={desk.projectId || ""}
              onChange={(e) => void saveSettings({ projectId: (e.currentTarget as HTMLSelectElement).value }, "Espace mis à jour.")}
            >
              <option value="">Sans projet</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </label>
          <section class="mt-2 flex flex-col gap-3 border-t border-base-300/70 pt-3">
            <p class="page-kicker">Communication</p>
            <label class="flex flex-col gap-1 text-sm">
              Adresse locale (IP ou URL)
              <input
                class="input input-bordered min-h-11 rounded-2xl"
                placeholder="http://192.168.1.42"
                value={localUrl}
                onInput={(e) => setLocalUrl((e.currentTarget as HTMLInputElement).value)}
              />
            </label>
            <div class="flex flex-wrap gap-2">
              <button class="btn btn-primary min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void saveSettings({ localUrl }, "Adresse locale enregistrée.")}>
                Enregistrer l’adresse
              </button>
              {localUrl ? <a class="btn btn-ghost min-h-11 rounded-2xl" href={localUrl} target="_blank" rel="noreferrer">Ouvrir</a> : null}
            </div>
            <p class="text-sm text-base-content/65">
              MQTT {desk.mqttHost || "défaut plateforme"} · {desk.topic}
              {desk.wifi?.ssid ? ` · Wi‑Fi ${desk.wifi.ssid}` : ""}
            </p>
            <label class="flex flex-col gap-1 text-sm">
              Jeton appareil
              <div class="flex gap-2">
                <input
                  class="input input-bordered min-h-11 flex-1 rounded-2xl font-mono text-xs"
                  type={showToken ? "text" : "password"}
                  readOnly
                  value={desk.deviceToken || ""}
                />
                <button
                  class="btn btn-ghost min-h-11 rounded-2xl"
                  type="button"
                  onClick={() => setShowToken(!showToken)}
                >
                  {showToken ? "Masquer" : "Voir"}
                </button>
                <button
                  class="btn btn-ghost min-h-11 rounded-2xl"
                  type="button"
                  onClick={() => void navigator.clipboard.writeText(desk.deviceToken || "")}
                >
                  Copier
                </button>
              </div>
            </label>
            <p class="text-xs text-base-content/55">
              Chaque commande MQTT porte ce jeton. La carte ne l’applique qu’après un flash USB qui l’embarque.
            </p>
            <button class="btn btn-ghost min-h-11 w-fit rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void saveSettings({ rotateToken: true }, "Nouveau jeton. Reflashez la carte pour l’activer.")}>
              Régénérer le jeton
            </button>
          </section>
          <button class="btn btn-ghost min-h-11 w-fit rounded-2xl text-error" type="button" disabled={busy !== ""} onClick={() => void remove()}>
            <Trash2 size={16} aria-hidden="true" /> {busy === "delete" ? "…" : "Supprimer l’appareil"}
          </button>
        </div>
      ) : null}

      {desk && tab === "schema" ? (
        <div class="flex flex-col gap-4">
          <section class="surface p-4">
            <h3 class="font-display text-xl font-bold mb-2">Schéma de câblage</h3>
            <p class="text-sm text-base-content/65 mb-3">{profileBlurb(desk.profile as never) || "Câblage enregistré au flash."}</p>
            <ComponentWiringSchema 
              board={board} 
              componentIds={deduceComponentIds(desk.profile, desk.bus)} 
            />
          </section>
          
          {desk.bus.length > 0 ? (
            <section class="surface p-4">
              <h3 class="font-display text-lg font-bold mb-2">Nœuds détectés</h3>
              <ul class="space-y-2">
                {desk.bus.map((node) => (
                  <li key={`${node.bus}-${node.address}`} class="rounded-xl bg-base-200/70 px-3 py-2 font-mono text-sm">
                    <span class="font-semibold">{node.bus.toUpperCase()}</span> {node.address}
                    {node.label ? <span class="text-base-content/65"> · {node.label}</span> : ""}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          
          {desk.gpioMap && Object.keys(desk.gpioMap).length > 0 ? (
            <details class="surface p-4">
              <summary class="cursor-pointer font-medium text-sm">Configuration GPIO (JSON)</summary>
              <pre class="mt-2 overflow-x-auto rounded-xl bg-base-200 p-3 text-xs">{JSON.stringify(desk.gpioMap, null, 2)}</pre>
            </details>
          ) : null}
        </div>
      ) : null}

      {desk && tab === "yaml" ? (
        <YamlEditor
          initialYaml={yaml}
          device={desk}
          onApply={async (newYaml, patches) => {
            await saveSettings({ ...patches, meta: { yaml: newYaml } }, "YAML appliqué à la fiche.");
            setYaml(newYaml);
          }}
        />
      ) : null}

      {desk && tab === "flash" ? (
        <div class="surface flex flex-col items-start gap-3 p-4">
          <p class="text-sm text-base-content/70">USB ouvre le wizard de flash. OTA envoie l’ordre au courtier si la carte est joignable.</p>
          <a class="btn btn-primary min-h-11 rounded-2xl" href={`/appareils/flash?device=${encodeURIComponent(desk.id)}`}>
            Reflasher en USB
          </a>
          <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runOta()}>
            <RefreshCw size={16} aria-hidden="true" /> {busy === "ota" ? "…" : "Demander un OTA"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

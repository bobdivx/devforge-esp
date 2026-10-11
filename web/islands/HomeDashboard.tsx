/** @jsxImportSource preact */
import { FlaskConical, Home, Plus, Radio, X } from "lucide-preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { apiJson, canEnter, roleOf, type SessionPayload } from "../lib/spaces";
import { Banner, Field, Loading } from "./Spaces";
import { HomeAssistantPanel } from "./HomeAssistant";

interface DeviceChip {
  id: string;
  name: string;
  online: boolean;
  alerting: boolean;
  lastSeenAt: string | null;
  chip: string;
}

interface SpaceStats {
  online: number;
  offline: number;
  alerting: number;
  total: number;
  devices: DeviceChip[];
}

interface SeriesPoint {
  at: string;
  label: string;
  production: number;
  lab: number;
}

interface Dashboard {
  production: SpaceStats;
  lab: SpaceStats;
  series: SeriesPoint[];
  mqtt: { mqtt: boolean; state: string; host: string; port: number; transport: string };
  homeAssistant: {
    configured: boolean;
    ok: boolean;
    state: string;
    url: string;
    version: string;
    location: string;
    message: string;
  };
}

interface Project {
  id: string;
  name: string;
  stage?: string;
}

function mqttLabel(state: string): { text: string; tone: string } {
  if (state === "up") return { text: "Courtier en ligne", tone: "bg-success" };
  if (state === "down") return { text: "Courtier arrêté", tone: "bg-error" };
  if (state === "unreachable") return { text: "Courtier injoignable", tone: "bg-error" };
  return { text: "Courtier inconnu", tone: "bg-warning" };
}

function haLabel(ha: Dashboard["homeAssistant"]): { text: string; tone: string } {
  if (!ha.configured || ha.state === "missing") return { text: "Jeton à renseigner", tone: "bg-warning" };
  if (ha.ok) return { text: ha.location || ha.version || "Connecté", tone: "bg-success" };
  if (ha.state === "denied") return { text: "Jeton refusé", tone: "bg-error" };
  return { text: "Injoignable", tone: "bg-error" };
}

function ActivityChart({ series }: { series: SeriesPoint[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let chart: { destroy: () => void } | null = null;
    let cancelled = false;
    void import("chart.js/auto").then(({ default: Chart }) => {
      if (cancelled || !canvasRef.current) return;
      chart = new Chart(canvasRef.current, {
        type: "bar",
        data: {
          labels: series.map((point) => {
            const at = new Date(`${point.at}:00:00.000Z`);
            return Number.isNaN(at.getTime()) ? point.label : at.toLocaleTimeString("fr-FR", { hour: "2-digit" });
          }),
          datasets: [
            {
              label: "Production",
              data: series.map((point) => point.production),
              backgroundColor: "#0d6e63",
              borderRadius: 4,
              barPercentage: 0.7,
              categoryPercentage: 0.8,
            },
            {
              label: "Lab",
              data: series.map((point) => point.lab),
              backgroundColor: "#0284c7",
              borderRadius: 4,
              barPercentage: 0.7,
              categoryPercentage: 0.8,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              display: true,
              position: "top",
              labels: { boxWidth: 8, padding: 8, font: { size: 11 }, usePointStyle: true },
            },
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: { maxTicksLimit: 6, font: { size: 10 } },
            },
            y: {
              beginAtZero: true,
              ticks: { precision: 0, font: { size: 10 } },
              grid: { color: "rgba(0,0,0,0.04)" },
            },
          },
        },
      });
    });
    return () => {
      cancelled = true;
      chart?.destroy();
    };
  }, [series]);
  return (
    <div class="relative h-32 w-full">
      <canvas ref={canvasRef} class="h-full w-full" role="img" aria-label="Messages MQTT des 12 dernières heures" />
    </div>
  );
}

function DonutChart({ series }: { series: SeriesPoint[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const totalProd = series.reduce((sum, p) => sum + p.production, 0);
  const totalLab = series.reduce((sum, p) => sum + p.lab, 0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let chart: { destroy: () => void } | null = null;
    let cancelled = false;
    void import("chart.js/auto").then(({ default: Chart }) => {
      if (cancelled || !canvasRef.current) return;
      chart = new Chart(canvasRef.current, {
        type: "doughnut",
        data: {
          labels: ["Production", "Lab"],
          datasets: [
            {
              data: [totalProd, totalLab],
              backgroundColor: ["#0d6e63", "#0284c7"],
              borderWidth: 0,
              hoverOffset: 4,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: "65%",
          plugins: {
            legend: {
              display: true,
              position: "bottom",
              labels: { boxWidth: 8, padding: 6, font: { size: 10 }, usePointStyle: true },
            },
          },
        },
      });
    });
    return () => {
      cancelled = true;
      chart?.destroy();
    };
  }, [totalProd, totalLab]);

  return (
    <div class="relative h-32 w-full max-w-[10rem] mx-auto">
      <canvas ref={canvasRef} class="h-full w-full" role="img" aria-label="Répartition des messages Production / Lab" />
    </div>
  );
}

function DeviceDots({ devices }: { devices: DeviceChip[] }) {
  if (devices.length === 0) return <p class="text-xs text-base-content/55">Aucun appareil dans cet espace.</p>;
  return (
    <ul class="mt-3 flex flex-col gap-1.5">
      {devices.slice(0, 4).map((device) => (
        <li key={device.id} class="flex items-center gap-2 text-xs">
          <span class={`h-2 w-2 shrink-0 rounded-full ${device.alerting ? "bg-warning" : device.online ? "bg-success" : "bg-base-300"}`} />
          <span class="truncate">{device.name}</span>
        </li>
      ))}
    </ul>
  );
}

export function HomeDashboard() {
  const [session, setSession] = useState<SessionPayload | null>(null);
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sheet, setSheet] = useState<"" | "create" | "ha">("");
  const [projects, setProjects] = useState<Project[]>([]);
  const [name, setName] = useState("");
  const [stage, setStage] = useState<"production" | "lab">("lab");
  const [projectId, setProjectId] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let stopped = false;
    async function load() {
      try {
        const nextSession = await apiJson<SessionPayload>("/api/session");
        if (stopped) return;
        setSession(nextSession);
        if (roleOf(nextSession) === "guest") return;
        const [nextDash, prodProjects] = await Promise.all([
          apiJson<Dashboard>("/api/dashboard"),
          apiJson<Project[]>("/api/projects?stage=production").catch(() => []),
        ]);
        if (stopped) return;
        setDash(nextDash);
        setProjects(prodProjects);
      } catch (err) {
        if (!stopped) setError(err instanceof Error ? err.message : "Tableau de bord injoignable.");
      } finally {
        if (!stopped) setLoading(false);
      }
    }
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  async function createDevice(event: Event) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      let targetProject = stage === "lab" ? "prj-lab" : projectId;
      if (stage === "production" && !targetProject) {
        const created = await apiJson<Project>("/api/projects", {
          method: "POST",
          body: JSON.stringify({ name, description: "Installation créée depuis l’accueil.", stage: "production" }),
        });
        targetProject = created.id;
      }
      const device = await apiJson<{ id: string }>("/api/devices", {
        method: "POST",
        body: JSON.stringify({ name, projectId: targetProject, profile: "generic" }),
      });
      location.href = `/appareils/fiche?id=${encodeURIComponent(device.id)}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Création impossible.");
      setPending(false);
    }
  }

  if (loading) return <Loading label="Ouverture du tableau de bord…" />;

  const role = roleOf(session);
  const signedIn = canEnter(role, "flotte");
  const mqtt = mqttLabel(dash?.mqtt.state || "");
  const ha = haLabel(
    dash?.homeAssistant || { configured: false, ok: false, state: "missing", url: "", version: "", location: "", message: "" },
  );

  return (
    <div class="flex flex-col gap-4">
      <Banner message={error} />
      <div class="dash-grid">
        <button class="hub-tile text-left" type="button" onClick={() => (signedIn ? setSheet("create") : (location.href = "/connexion"))}>
          <span class="hub-tile-icon bg-teal-soft text-teal">
            <Plus size={22} strokeWidth={2.2} aria-hidden="true" />
          </span>
          <span class="mt-auto block w-full">
            <span class="block font-display text-base font-bold">Nouveau</span>
            <span class="mt-0.5 block text-xs text-base-content/55">Prod ou lab</span>
          </span>
        </button>

        <a class="hub-tile" href="/projets">
          <span class={`hub-tile-dot ${dash && dash.production.online > 0 ? "bg-success" : "bg-base-300"}`} />
          <span class="hub-tile-icon bg-teal-soft text-teal">
            <span class="font-display text-sm font-bold">{dash ? dash.production.online : "–"}</span>
          </span>
          <span class="mt-auto block w-full">
            <span class="block font-display text-base font-bold">Production</span>
            <span class="mt-0.5 block text-xs text-base-content/55">
              {dash ? `${dash.production.online}/${dash.production.total} en ligne` : "Connexion requise"}
            </span>
          </span>
          {dash ? <DeviceDots devices={dash.production.devices} /> : null}
        </a>

        <a class="hub-tile" href="/lab">
          <span class={`hub-tile-dot ${dash && dash.lab.online > 0 ? "bg-success" : "bg-base-300"}`} />
          <span class="hub-tile-icon bg-sky-soft text-sky">
            <FlaskConical size={22} strokeWidth={1.9} aria-hidden="true" />
          </span>
          <span class="mt-auto block w-full">
            <span class="block font-display text-base font-bold">Lab</span>
            <span class="mt-0.5 block text-xs text-base-content/55">
              {dash ? `${dash.lab.online}/${dash.lab.total} en ligne` : "Essais"}
            </span>
          </span>
          {dash ? <DeviceDots devices={dash.lab.devices} /> : null}
        </a>

        <a class="hub-tile" href="/admin/mqtt">
          <span class={`hub-tile-dot ${mqtt.tone}`} />
          <span class="hub-tile-icon bg-sky-soft text-sky">
            <Radio size={22} strokeWidth={1.9} aria-hidden="true" />
          </span>
          <span class="mt-auto block w-full">
            <span class="block font-display text-base font-bold">MQTT</span>
            <span class="mt-0.5 block truncate text-xs text-base-content/55">
              {dash ? `${mqtt.text} · ${dash.mqtt.host || "—"}${dash.mqtt.port ? `:${dash.mqtt.port}` : ""}` : mqtt.text}
            </span>
          </span>
        </a>

        <button class="hub-tile text-left" type="button" onClick={() => setSheet("ha")}>
          <span class={`hub-tile-dot ${ha.tone}`} />
          <span class="hub-tile-icon bg-amber-soft text-amber">
            <Home size={22} strokeWidth={1.9} aria-hidden="true" />
          </span>
          <span class="mt-auto block w-full">
            <span class="block font-display text-base font-bold">Home Assistant</span>
            <span class="mt-0.5 block truncate text-xs text-base-content/55">{ha.text}</span>
          </span>
        </button>

        <section class="surface dash-wide p-3">
          <div class="mb-2 flex items-end justify-between gap-3">
            <div>
              <p class="page-kicker">Activité</p>
              <h2 class="font-display text-base font-bold">Messages (12 h)</h2>
            </div>
            <p class="text-xs text-base-content/55">
              {dash ? `${dash.production.alerting + dash.lab.alerting} alerte${dash.production.alerting + dash.lab.alerting > 1 ? "s" : ""}` : ""}
            </p>
          </div>
          {dash ? (
            <div class="flex flex-col gap-4 sm:flex-row sm:items-center">
              <div class="min-w-0 flex-1">
                <ActivityChart series={dash.series} />
              </div>
              <div class="w-full shrink-0 sm:w-40">
                <DonutChart series={dash.series} />
              </div>
            </div>
          ) : (
            <p class="text-sm text-base-content/60">Connectez-vous pour voir l’activité.</p>
          )}
        </section>
      </div>

      {!session?.user ? (
        <div class="flex flex-wrap gap-2">
          <a class="btn btn-primary min-h-12 rounded-2xl px-5" href="/connexion">
            Se connecter
          </a>
        </div>
      ) : null}

      {sheet ? (
        <div class="sheet-backdrop" role="presentation" onClick={() => setSheet("")}>
          <div class="sheet-panel" role="dialog" aria-modal="true" aria-label={sheet === "create" ? "Nouvel appareil" : "Home Assistant"} onClick={(event) => event.stopPropagation()}>
            <div class="mb-3 flex items-center justify-between gap-3">
              <h2 class="font-display text-2xl font-bold">{sheet === "create" ? "Nouvel appareil" : "Home Assistant"}</h2>
              <button class="btn btn-ghost btn-sm rounded-xl" type="button" onClick={() => setSheet("")} aria-label="Fermer">
                <X size={18} />
              </button>
            </div>
            {sheet === "create" ? (
              <form class="flex flex-col gap-3" onSubmit={createDevice}>
                <Field label="Nom">
                  <input
                    class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
                    required
                    minLength={2}
                    value={name}
                    onInput={(event) => setName((event.currentTarget as HTMLInputElement).value)}
                  />
                </Field>
                <fieldset class="flex gap-2">
                  <legend class="mb-1.5 text-sm font-medium">Espace</legend>
                  <label class={`btn min-h-11 flex-1 rounded-2xl ${stage === "production" ? "btn-primary" : "btn-ghost"}`}>
                    <input class="sr-only" type="radio" name="stage" checked={stage === "production"} onChange={() => setStage("production")} />
                    Production
                  </label>
                  <label class={`btn min-h-11 flex-1 rounded-2xl ${stage === "lab" ? "btn-primary" : "btn-ghost"}`}>
                    <input class="sr-only" type="radio" name="stage" checked={stage === "lab"} onChange={() => setStage("lab")} />
                    Lab
                  </label>
                </fieldset>
                {stage === "production" && projects.length > 0 ? (
                  <Field label="Projet existant (optionnel)">
                    <select
                      class="select select-bordered min-h-11 w-full rounded-2xl bg-base-100"
                      value={projectId}
                      onChange={(event) => setProjectId((event.currentTarget as HTMLSelectElement).value)}
                    >
                      <option value="">Créer un projet au nom de l’appareil</option>
                      {projects.map((project) => (
                        <option key={project.id} value={project.id}>
                          {project.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                ) : null}
                <button class="btn btn-primary min-h-11 rounded-2xl" type="submit" disabled={pending}>
                  {pending ? "Création…" : "Créer et ouvrir"}
                </button>
              </form>
            ) : role === "admin" ? (
              <HomeAssistantPanel compact />
            ) : (
              <div class="flex flex-col gap-3">
                <p class="text-sm text-base-content/70">
                  {dash?.homeAssistant.ok
                    ? `Relié${dash.homeAssistant.location ? ` à ${dash.homeAssistant.location}` : ""}.`
                    : "Le jeton Home Assistant se configure depuis un compte admin."}
                </p>
                <a class="btn btn-primary min-h-11 rounded-2xl" href="/admin/home-assistant">
                  Ouvrir le réglage
                </a>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

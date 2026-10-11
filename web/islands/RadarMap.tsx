/** @jsxImportSource preact */
import { useEffect, useRef } from "preact/hooks";

export interface RadarPoint {
  id: string;
  x: number;
  y: number;
  distance: number;
  angle: number;
  speed: number;
  unit: string;
  toward: boolean;
  model: string;
  at: string;
}

export function pointsFromTelemetry(
  rows: { key: string; value: string | null; at: string; tags?: Record<string, unknown> | null }[],
): RadarPoint[] {
  const latest = new Map<string, RadarPoint>();
  for (const row of rows) {
    if (!/^target_\d+$/.test(row.key)) continue;
    const tags = row.tags || {};
    const distance = Number(row.value);
    const x = Number(tags.x);
    const y = Number(tags.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (latest.has(row.key)) continue;
    const model = String(tags.model || "ld2451");
    latest.set(row.key, {
      id: row.key,
      x,
      y,
      distance: Number.isFinite(distance) ? distance : Math.hypot(x, y),
      angle: Number(tags.a ?? tags.angle ?? 0),
      speed: Number(tags.s ?? tags.speed ?? 0),
      unit: String(tags.su || (model === "ld2450" ? "m/s" : "km/h")),
      toward: tags.d === 1 || tags.dir === "toward",
      model,
      at: row.at,
    });
  }
  return [...latest.values()];
}

function viewOf(points: RadarPoint[]): { range: number; beam: number; title: string; rings: number[] } {
  const model = points[0]?.model;
  if (model === "ld2450") {
    return { range: 8, beam: 60, title: "Plan LD2450 — devant en haut, ±60°", rings: [2, 4, 6, 8] };
  }
  return { range: 40, beam: 15, title: "Plan LD2451 — devant en haut, ±15°", rings: [10, 20, 30, 40] };
}

/** Plan : radar en bas, Y devant, X à droite. Le cône dépend du module. */
/**
 * `legacy` : points issus du firmware maison (télémétrie MQTT). Son décodage LD2451 (cibles de
 * 13 octets) et ses commandes de profil ne suivent pas le protocole HLK : affichage non fiable.
 */
export function RadarMap({ points, legacy = false }: { points: RadarPoint[]; legacy?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const view = viewOf(points);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const ox = w / 2;
    const oy = h - 28;
    const scale = (h - 48) / view.range;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#0f1720";
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = "rgba(148,163,184,0.25)";
    ctx.lineWidth = 1;
    for (const ring of view.rings) {
      ctx.beginPath();
      ctx.arc(ox, oy, ring * scale, Math.PI, 0);
      ctx.stroke();
      ctx.fillStyle = "rgba(226,232,240,0.7)";
      ctx.font = "11px sans-serif";
      ctx.fillText(`${ring} m`, ox + 6, oy - ring * scale - 4);
    }

    const edge = Math.tan((view.beam * Math.PI) / 180) * view.range;
    ctx.strokeStyle = "rgba(251,191,36,0.85)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox + edge * scale, oy - view.range * scale);
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox - edge * scale, oy - view.range * scale);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = "rgba(226,232,240,0.35)";
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox, oy - view.range * scale);
    ctx.stroke();

    for (const point of points) {
      const px = ox + point.x * scale;
      const py = oy - point.y * scale;
      ctx.fillStyle = point.toward ? "#fb923c" : "#38bdf8";
      ctx.beginPath();
      ctx.arc(px, py, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#e2e8f0";
      ctx.font = "12px sans-serif";
      const dir = point.toward ? "approche" : "éloigne";
      ctx.fillText(
        `${point.distance.toFixed(1)} m · ${point.speed.toFixed(1)} ${point.unit} ${dir}`,
        px + 10,
        py - 6,
      );
    }

    ctx.fillStyle = "#e2e8f0";
    ctx.font = "12px sans-serif";
    ctx.fillText(points.length ? `${points.length} cible(s)` : "Aucune cible", 12, 20);
  }, [points, view.range, view.beam]);

  return (
    <div class="surface p-3">
      {legacy && points[0]?.model !== "ld2450" ? (
        <p class="mb-3 rounded-xl bg-warning/15 p-3 text-sm" role="alert" data-testid="radar-legacy-warning">
          <span class="font-semibold">Radar LD2451 sous firmware maison : affichage non fiable.</span> Son décodage ne suit pas le protocole HLK (cibles ignorées ou
          fantaisistes) et son profil de détection n’est jamais appliqué. Migrez vers ESPHome (onglet Flash) : le composant DevForge LD2451 est corrigé.
        </p>
      ) : null}
      <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-base-content/45">{view.title}</p>
      <canvas ref={ref} width={640} height={420} class="w-full rounded-xl" />
      <p class="mt-2 text-xs text-base-content/55">
        LD2450 : pièce, ±60°, environ 6 m. LD2451 : couloir véhicules, ±15°, jusqu’à 100 m. Les objets immobiles ne sont pas dessinés.
      </p>
    </div>
  );
}

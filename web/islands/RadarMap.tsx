/** @jsxImportSource preact */
import { useEffect, useRef } from "preact/hooks";

export interface RadarPoint {
  id: string;
  x: number;
  y: number;
  distance: number;
  angle: number;
  speed: number;
  toward: boolean;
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
    latest.set(row.key, {
      id: row.key,
      x,
      y,
      distance: Number.isFinite(distance) ? distance : Math.hypot(x, y),
      angle: Number(tags.a ?? tags.angle ?? 0),
      speed: Number(tags.s ?? tags.speed ?? 0),
      toward: tags.d === 1 || tags.dir === "toward",
      at: row.at,
    });
  }
  return [...latest.values()];
}

/** Plan polaire : radar en bas, Y devant, X à droite, faisceau ±15°. */
export function RadarMap({ points, range = 40 }: { points: RadarPoint[]; range?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const ox = w / 2;
    const oy = h - 28;
    const scale = (h - 48) / range;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#0f1720";
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = "rgba(148,163,184,0.25)";
    ctx.lineWidth = 1;
    for (const ring of [10, 20, 30, 40]) {
      if (ring > range) continue;
      ctx.beginPath();
      ctx.arc(ox, oy, ring * scale, Math.PI, 0);
      ctx.stroke();
      ctx.fillStyle = "rgba(226,232,240,0.7)";
      ctx.font = "11px sans-serif";
      ctx.fillText(`${ring} m`, ox + 6, oy - ring * scale - 4);
    }

    const edge = Math.tan((15 * Math.PI) / 180) * range;
    ctx.strokeStyle = "rgba(251,191,36,0.85)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox + edge * scale, oy - range * scale);
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox - edge * scale, oy - range * scale);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = "rgba(226,232,240,0.35)";
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox, oy - range * scale);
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
      ctx.fillText(`${point.distance.toFixed(0)} m · ${point.speed.toFixed(0)} km/h ${dir}`, px + 10, py - 6);
    }

    ctx.fillStyle = "#e2e8f0";
    ctx.font = "12px sans-serif";
    ctx.fillText(points.length ? `${points.length} cible(s) mobile(s)` : "Aucune cible en mouvement", 12, 20);
  }, [points, range]);

  return (
    <div class="surface p-3">
      <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-base-content/45">
        Plan LD2451 — devant en haut, ±15°
      </p>
      <canvas ref={ref} width={640} height={420} class="w-full rounded-xl" />
      <p class="mt-2 text-xs text-base-content/55">
        Les murs et objets immobiles ne sont pas dessinés. Seules les cibles en mouvement remontent.
      </p>
    </div>
  );
}

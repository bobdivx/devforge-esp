/** Série affichée dans l'onglet Données : une mesure, dernière heure, 120 points au plus. */
export const CHART_MAX_POINTS = 120;
export const CHART_WINDOW_MS = 60 * 60 * 1000;

export interface ChartItem {
  at: string;
  kind: string;
  key: string;
  value: string | null;
  unit: string | null;
}

export function chartSeries(items: ChartItem[], now = Date.now()): { key: string; unit: string; points: { at: number; value: number }[] } | null {
  const metrics = items.filter((row) => row.kind !== "event" && row.value != null && Number.isFinite(Number(row.value)));
  if (!metrics.length) return null;
  // Clé la plus fréquente (le journal mélange plusieurs mesures : target_1, temp_c…)
  const counts = new Map<string, number>();
  for (const row of metrics) counts.set(row.key, (counts.get(row.key) || 0) + 1);
  const key = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const points = metrics
    .filter((row) => row.key === key)
    .map((row) => ({ at: Date.parse(row.at), value: Number(row.value) }))
    .filter((p) => Number.isFinite(p.at) && now - p.at <= CHART_WINDOW_MS)
    .sort((a, b) => a.at - b.at)
    .slice(-CHART_MAX_POINTS);
  const unit = metrics.find((row) => row.key === key)?.unit || "";
  return { key, unit, points };
}

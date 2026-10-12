/** @jsxImportSource preact */
import type { ComponentChildren } from "preact";
import { t } from "../i18n";

function downsample(values: number[], maxPoints: number): number[] {
  if (values.length <= maxPoints) return values;
  const out: number[] = [];
  const last = values.length - 1;
  for (let i = 0; i < maxPoints; i++) {
    const index = Math.round((i / (maxPoints - 1)) * last);
    out.push(values[index]!);
  }
  return out;
}

export function MiniCurve({ values, danger = false }: { values: number[]; danger?: boolean }) {
  if (values.length < 2) return null;

  const sampled = downsample(values, 28);
  const min = Math.min(...sampled);
  const max = Math.max(...sampled);
  const span = max - min;
  const pad = span > 0 ? span * 0.22 : Math.max(Math.abs(max) * 0.05, 0.4);
  const yMin = min - pad;
  const yMax = max + pad;
  const yRange = yMax - yMin || 1;
  const w = 120;
  const h = 36;

  const points = sampled.map((value, index) => {
    const x = (index / (sampled.length - 1)) * w;
    const y = 1 + ((yMax - value) / yRange) * (h - 2);
    return { x, y };
  });

  const line = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)},${point.y.toFixed(2)}`)
    .join(" ");
  const area = `${line} L${w.toFixed(2)},${h.toFixed(2)} L0,${h.toFixed(2)} Z`;
  const stroke = danger ? "var(--color-error)" : "var(--color-primary)";
  const fill = danger
    ? "color-mix(in oklab, var(--color-error) 18%, transparent)"
    : "color-mix(in oklab, var(--color-primary) 16%, transparent)";

  return (
    <svg class="record-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={area} fill={fill} />
      <path
        d={line}
        fill="none"
        stroke={stroke}
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        vector-effect="non-scaling-stroke"
      />
    </svg>
  );
}

export function RecordTile({
  icon,
  title,
  hint,
  value,
  series,
  danger = false,
  warn = false,
  actionLabel,
  actionPending,
  onAction,
  onClick,
}: {
  icon: ComponentChildren;
  title: string;
  hint: string;
  value: string;
  series?: number[];
  danger?: boolean;
  warn?: boolean;
  actionLabel?: string;
  actionPending?: boolean;
  onAction?: () => void;
  onClick: () => void;
}) {
  return (
    <div class={`record-tile ${danger ? "is-danger" : warn ? "is-warn" : ""}`}>
      <button type="button" class="record-tile-body" onClick={onClick}>
        <span class="record-tile-head">
          <span class="record-tile-icon">{icon}</span>
          <span class="record-tile-meta">
            <span class="record-tile-title" title={title}>
              {title}
            </span>
            <span class="record-tile-hint" title={hint}>
              {hint}
            </span>
          </span>
        </span>
        <span class="record-tile-value">{value}</span>
        {series && series.length >= 2 ? (
          <span class="record-tile-spark">
            <MiniCurve values={series} danger={danger} />
          </span>
        ) : null}
      </button>
      {actionLabel && onAction ? (
        <button
          type="button"
          class="quick-btn quick-btn-primary"
          disabled={actionPending}
          onClick={(event) => {
            event.stopPropagation();
            onAction();
          }}
        >
          {actionPending ? "…" : actionLabel}
        </button>
      ) : null}
    </div>
  );
}

export const tileGrid = "tile-grid";

export function DetailSheet({
  title,
  hint,
  onClose,
  children,
}: {
  title: string;
  hint?: string;
  onClose: () => void;
  children: ComponentChildren;
}) {
  return (
    <div class="sheet-backdrop" onClick={onClose}>
      <div
        class="sheet-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="record-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <h2 id="record-title" class="font-display text-2xl font-bold tracking-tight text-balance">
              {title}
            </h2>
            {hint ? <p class="text-sm text-base-content/60">{hint}</p> : null}
          </div>
          <button class="btn btn-ghost min-h-11 shrink-0 rounded-xl" type="button" onClick={onClose}>
            {t("common.close")}
          </button>
        </div>
        <div class="mt-4 flex flex-col gap-3">{children}</div>
      </div>
    </div>
  );
}

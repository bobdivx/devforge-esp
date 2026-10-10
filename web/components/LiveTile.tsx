/** @jsxImportSource preact */
import type { ComponentChildren } from "preact";
import { Activity, TrendingUp, Wifi, Clock } from "lucide-preact";

export interface LiveTileProps {
  title: string;
  href?: string;
  icon?: ComponentChildren;
  status?: "online" | "offline" | "warning" | "idle";
  badge?: string;
  meta?: {
    rssi?: number;
    uptime?: number;
    lastSeen?: Date;
    value?: string;
    trend?: number[];
  };
  actions?: Array<{
    label: string;
    icon?: ComponentChildren;
    onClick: () => void;
    variant?: "primary" | "secondary" | "ghost";
  }>;
  children?: ComponentChildren;
  variant?: "default" | "add" | "compact";
  onClick?: () => void;
  loading?: boolean;
}

function StatusDot({ status }: { status: LiveTileProps["status"] }) {
  if (!status) return null;

  const colors = {
    online: "bg-success",
    offline: "bg-base-300",
    warning: "bg-warning",
    idle: "bg-info",
  };

  const animate = status === "online" ? "animate-pulse" : "";

  return (
    <span class={`w-2.5 h-2.5 rounded-full ${colors[status]} ${animate}`} />
  );
}

function SignalBars({ rssi }: { rssi?: number }) {
  if (!rssi) return null;

  const strength = rssi > -50 ? 4 : rssi > -60 ? 3 : rssi > -70 ? 2 : 1;
  const color = rssi > -60 ? "text-success" : rssi > -70 ? "text-warning" : "text-error";

  return (
    <div class={`flex items-end gap-0.5 ${color}`}>
      {[1, 2, 3, 4].map((bar) => (
        <div
          key={bar}
          class={`w-1 transition-all duration-300 ${
            bar <= strength ? "opacity-100" : "opacity-20"
          }`}
          style={{ height: `${bar * 3}px` }}
        />
      ))}
    </div>
  );
}

function Sparkline({ data }: { data?: number[] }) {
  if (!data || data.length < 2) return null;

  const max = Math.max(...data);
  const min = Math.min(...data);
  const range = max - min || 1;

  const points = data
    .map((value, i) => {
      const x = (i / (data.length - 1)) * 40;
      const y = 16 - ((value - min) / range) * 12;
      return `${x},${y}`;
    })
    .join(" ");

  return (
    <svg width="40" height="16" class="opacity-60">
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="motion-safe:animate-[draw_1s_ease-out]"
      />
    </svg>
  );
}

export function LiveTile({
  title,
  href,
  icon,
  status,
  badge,
  meta,
  actions,
  children,
  variant = "default",
  onClick,
  loading,
}: LiveTileProps) {
  const isAddTile = variant === "add";
  const isCompact = variant === "compact";

  const baseClasses = `
    card bg-base-100 shadow-md hover:shadow-xl
    transition-all duration-300 ease-out
    hover:-translate-y-1
    motion-safe:hover:scale-[1.02]
    ${!isAddTile ? "border border-base-200" : "border-2 border-dashed border-base-300"}
    ${loading ? "opacity-50 pointer-events-none" : ""}
    ${onClick || href ? "cursor-pointer" : ""}
  `.trim();

  const content = (
    <div class={`card-body ${isCompact ? "p-4" : "p-6"} relative overflow-hidden`}>
      {/* Background gradient subtle */}
      <div class="absolute inset-0 bg-gradient-to-br from-primary/5 via-transparent to-secondary/5 opacity-0 group-hover:opacity-100 transition-opacity duration-500" />

      {/* Contenu */}
      <div class="relative z-10">
        {/* En-tête */}
        <div class="flex items-start justify-between mb-3">
          <div class="flex items-center gap-3 flex-1 min-w-0">
            {/* Icône */}
            {icon && (
              <div
                class={`
                ${isAddTile ? "text-base-content/40" : "text-primary"}
                transition-transform duration-300
                group-hover:scale-110 group-hover:rotate-6
              `}
              >
                {icon}
              </div>
            )}

            {/* Titre */}
            <div class="flex-1 min-w-0">
              <h3 class="card-title text-base font-semibold truncate mb-1">
                {title}
              </h3>

              {/* Métadonnées */}
              {meta && !isAddTile && (
                <div class="flex items-center gap-2 text-xs text-base-content/60">
                  {status && <StatusDot status={status} />}

                  {meta.rssi && (
                    <div class="flex items-center gap-1">
                      <SignalBars rssi={meta.rssi} />
                      <span>{meta.rssi} dBm</span>
                    </div>
                  )}

                  {meta.uptime && (
                    <div class="flex items-center gap-1">
                      <Clock class="w-3 h-3" />
                      <span>{formatUptime(meta.uptime)}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Badge */}
          {badge && (
            <div class="badge badge-sm badge-primary motion-safe:animate-[fadeIn_0.3s_ease-out]">
              {badge}
            </div>
          )}
        </div>

        {/* Valeur principale + Sparkline */}
        {meta?.value && !isAddTile && (
          <div class="flex items-end justify-between mb-3">
            <div class="text-3xl font-bold text-base-content motion-safe:animate-[countUp_0.5s_ease-out]">
              {meta.value}
            </div>
            {meta.trend && <Sparkline data={meta.trend} />}
          </div>
        )}

        {/* Contenu custom */}
        {children && <div class="mb-3">{children}</div>}

        {/* Actions rapides */}
        {actions && actions.length > 0 && (
          <div class="card-actions justify-end gap-2 mt-auto pt-3 border-t border-base-200">
            {actions.map((action, i) => (
              <button
                key={i}
                onClick={(e: any) => {
                  if (e) {
                    e.preventDefault();
                    e.stopPropagation();
                  }
                  action.onClick();
                }}
                class={`
                  btn btn-sm
                  ${action.variant === "primary" ? "btn-primary" : ""}
                  ${action.variant === "secondary" ? "btn-secondary" : ""}
                  ${action.variant === "ghost" ? "btn-ghost" : ""}
                  ${!action.variant ? "btn-outline" : ""}
                  motion-safe:hover:scale-105
                  transition-transform duration-200
                `}
              >
                {action.icon}
                {action.label}
              </button>
            ))}
          </div>
        )}

        {/* État vide tuile "+" */}
        {isAddTile && (
          <div class="text-center text-base-content/40 py-4">
            <div class="text-sm font-medium">Ajouter un appareil</div>
          </div>
        )}

        {/* Loading overlay */}
        {loading && (
          <div class="absolute inset-0 bg-base-100/80 backdrop-blur-sm flex items-center justify-center">
            <span class="loading loading-spinner loading-lg text-primary" />
          </div>
        )}
      </div>
    </div>
  );

  if (href) {
    return (
      <a href={href} class={`${baseClasses} group`}>
        {content}
      </a>
    );
  }

  if (onClick) {
    return (
      <button onClick={onClick} class={`${baseClasses} group text-left w-full`}>
        {content}
      </button>
    );
  }

  return <div class={`${baseClasses} group`}>{content}</div>;
}

function formatUptime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 24) return `${Math.floor(h / 24)}j`;
  if (h > 0) return `${h}h${m}m`;
  return `${m}min`;
}

// Animations CSS à ajouter dans global.css
export const LIVE_TILE_ANIMATIONS = `
@keyframes fadeIn {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: translateY(0); }
}

@keyframes countUp {
  from { opacity: 0; transform: scale(0.8); }
  to { opacity: 1; transform: scale(1); }
}

@keyframes draw {
  from { stroke-dashoffset: 100; stroke-dasharray: 100; }
  to { stroke-dashoffset: 0; stroke-dasharray: 100; }
}

@media (prefers-reduced-motion: reduce) {
  .motion-safe\\:animate-pulse,
  .motion-safe\\:animate-\\[fadeIn_0\\.3s_ease-out\\],
  .motion-safe\\:animate-\\[countUp_0\\.5s_ease-out\\],
  .motion-safe\\:animate-\\[draw_1s_ease-out\\],
  .motion-safe\\:hover\\:scale-105,
  .motion-safe\\:hover\\:scale-\\[1\\.02\\] {
    animation: none !important;
    transform: none !important;
  }
}
`;

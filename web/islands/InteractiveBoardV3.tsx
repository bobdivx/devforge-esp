/** @jsxImportSource preact */
/**
 * Schéma de câblage générique, alimenté UNIQUEMENT par le modèle dérivé du YAML ESPHome.
 * Dessin par protocole (I²C en bus partagé, UART croisé, 1-Wire + pull-up 4,7 kΩ, SPI, GPIO,
 * analogique, PWM, relais). Silhouette détaillée seulement si component-shapes en a une.
 * Bureau : carte au centre, modules de part et d'autre (côté choisi selon les broches),
 * routage orthogonal par couloirs. Mobile : vue carte + une fiche de câblage par module.
 */
import { useEffect, useMemo, useState } from "preact/hooks";
import type { EspComponent } from "../lib/esp-components";
import { resolveVariant, type BoardPad } from "../lib/esp-boards";
import { WIRE_COLORS } from "../lib/esp-pinout";
import { getComponentShape } from "../lib/component-shapes";
import type { EsphomeModel } from "../lib/esphome-model";
import { genericPads, schemaFromModel, type SchemaGraph, type SchemaModule, type SchemaPin } from "../lib/schema-model";
import { pinWarnings, chipOf } from "../lib/pin-engine";
import { t } from "../i18n";

const FONT = "ui-monospace, SFMono-Regular, Menlo, monospace";
const KIND_LABEL: Record<SchemaModule["kind"], string> = {
  i2c: "I²C",
  uart: "UART",
  spi: "SPI",
  one_wire: "1-Wire",
  gpio_in: t("interactiveBoardV3.gpio_input"),
  relay: t("interactiveBoardV3.relay"),
  analog: t("interactiveBoardV3.analog"),
  pwm: "PWM",
  led_strip: t("interactiveBoardV3.addressable_leds"),
  i2s: "I²S",
  generic: "GPIO",
};
const DOMAIN_FR: Record<string, string> = {
  sensor: "capteur",
  binary_sensor: t("interactiveBoardV3.binary_sensor"),
  switch: "interrupteur",
  light: t("interactiveBoardV3.light"),
  output: "sortie",
  fan: "ventilateur",
  cover: "volet",
  display: t("interactiveBoardV3.display"),
  button: "bouton",
  number: "nombre",
  select: "choix",
  text_sensor: "texte",
  climate: "climat",
  lock: "serrure",
};

function color(pin: SchemaPin) {
  if (pin.rail === "GND") return WIRE_COLORS.gnd;
  if (pin.rail) return WIRE_COLORS.vcc;
  return WIRE_COLORS[pin.role] || WIRE_COLORS.signal;
}

function subtitle(m: SchemaModule) {
  const domains = m.domains.map((d) => DOMAIN_FR[d] || d).join(", ");
  const addr = m.address && /^(0x[0-9a-f]+|\d+)$/i.test(m.address) ? m.address : "";
  return [KIND_LABEL[m.kind], domains, addr].filter(Boolean).join(" · ");
}

interface Layout {
  pads: BoardPad[];
  boardTitle: string;
  boardX: number;
  boardY: number;
  boardW: number;
  boardH: number;
  padY: (pad: BoardPad) => number;
  padX: (pad: BoardPad) => number;
  modules: (SchemaModule & { side: "left" | "right"; x: number; y: number; w: number; h: number; shapeH: number })[];
  viewW: number;
  viewH: number;
}

const PITCH = 26;
const PIN_ROW = 26;
const MOD_W = 210;

function padFor(pads: BoardPad[], gpio: number | null) {
  return gpio == null ? undefined : pads.find((p) => p.gpio === gpio);
}

function layoutDesktop(g: SchemaGraph, extra: number[] = []): Layout {
  const variant = g.variant ? resolveVariant(g.variant) : null;
  const pads = variant ? variant.pads : genericPads([...new Set([...g.gpios, ...extra])].sort((a, b) => a - b), g.family, g.modules);
  const maxRow = Math.max(...pads.map((p) => p.row), 1);
  const boardW = 210;
  // Côté de chaque module d'abord, puis largeur juste nécessaire (couloirs de fils compris).
  const sideOf = (m: SchemaModule, counts: { left: number; right: number }) => {
    let l = 0;
    let r = 0;
    for (const p of m.pins) {
      const pad = padFor(pads, p.gpio);
      if (pad?.side === "left") l++;
      else if (pad) r++;
    }
    const side: "left" | "right" = l > r ? "left" : r > l ? "right" : counts.left <= counts.right ? "left" : "right";
    counts[side]++;
    return side;
  };
  const tmp = { left: 0, right: 0 };
  const sides = g.modules.map((m) => sideOf(m, tmp));
  const lanesOn = (side: "left" | "right") => g.modules.filter((_, i) => sides[i] === side).reduce((n, m) => n + m.pins.filter((p) => p.gpio != null).length, 0);
  const channel = (side: "left" | "right") => Math.max(110, 60 + lanesOn(side) * 16);
  const leftW = tmp.left ? 20 + MOD_W + channel("left") : 90;
  const rightW = tmp.right ? 20 + MOD_W + channel("right") : 90;
  const viewW = leftW + boardW + rightW;
  const boardX = leftW;
  const boardY = 40;
  const firstY = boardY + 70;
  const boardH = 70 + maxRow * PITCH + 50;
  const padY = (p: BoardPad) => firstY + p.row * PITCH;
  const padX = (p: BoardPad) => (p.side === "left" ? boardX : boardX + boardW);
  const placed = g.modules.map((m, idx) => {
    let ys = 0;
    let n = 0;
    for (const p of m.pins) {
      const pad = padFor(pads, p.gpio);
      if (!pad) continue;
      ys += padY(pad);
      n++;
    }
    const side = sides[idx];
    const shape = m.overlayId ? getComponentShape({ id: m.overlayId } as EspComponent) : null;
    const shapeH = shape ? 78 : 0;
    const h = 58 + shapeH + m.pins.length * PIN_ROW + 8 + (m.pullup ? 24 : 0);
    return { ...m, side, x: side === "left" ? 20 : viewW - 20 - MOD_W, y: n ? ys / n - h / 2 : boardY, w: MOD_W, h, shapeH };
  });
  for (const side of ["left", "right"] as const) {
    let cursor = 20;
    for (const m of placed.filter((p) => p.side === side).sort((a, b) => a.y - b.y)) {
      m.y = Math.max(cursor, m.y);
      cursor = m.y + m.h + 26;
    }
  }
  const viewH = Math.max(boardY + boardH + 40, ...placed.map((m) => m.y + m.h + 30));
  return { pads, boardTitle: variant?.title || t("interactiveBoardV3.pins_use", { chipLabel: g.chipLabel }), boardX, boardY, boardW, boardH, padY, padX, modules: placed, viewW, viewH };
}

function pinPoint(m: Layout["modules"][number], i: number) {
  const y = m.y + 58 + m.shapeH + i * PIN_ROW + PIN_ROW / 2;
  return { x: m.side === "left" ? m.x + m.w : m.x, y };
}

interface Net {
  key: string;
  pad: BoardPad;
  color: string;
  label: string;
  ends: { x: number; y: number; side: "left" | "right"; gpio: number }[];
}

/** Regroupe les fils : un bus partagé (SDA, SCL, DATA 1-Wire, SCK…) = un seul réseau. */
function nets(L: Layout): Net[] {
  const map = new Map<string, Net>();
  for (const m of L.modules) {
    m.pins.forEach((p, i) => {
      const pad = padFor(L.pads, p.gpio);
      if (!pad || p.gpio == null) return;
      const key = p.bus ? `${p.bus}:${p.label}:${m.side}` : `${m.id}:${i}`;
      const net = map.get(key) || { key, pad, color: color(p), label: `GPIO${p.gpio}`, ends: [] };
      net.ends.push({ ...pinPoint(m, i), side: m.side, gpio: p.gpio });
      map.set(key, net);
    });
  }
  return [...map.values()];
}

const POWER_COLOR: Record<string, string> = { GND: "#111827", "3V3": "#dc2626", "5V": "#9f1239" };
const POWER_PAD: Record<string, string[]> = { GND: ["gnd"], "3V3": ["3v3"], "5V": ["5v", "vin"] };

/** Fils d'alimentation discrets : un rail vertical par tension et par côté, relié à la pastille de la carte. */
function PowerWires({ L }: { L: Layout }) {
  const out: preact.JSX.Element[] = [];
  for (const side of ["left", "right"] as const) {
    const mods = L.modules.filter((m) => m.side === side);
    ["GND", "3V3", "5V"].forEach((rail, idx) => {
      const ends = mods.flatMap((m) => m.pins.map((p, i) => (p.rail === rail ? pinPoint(m, i) : null)).filter(Boolean)) as { x: number; y: number }[];
      if (!ends.length) return;
      const x = side === "left" ? 20 + MOD_W + 6 + idx * 5 : L.viewW - 20 - MOD_W - 6 - idx * 5;
      const pads = L.pads.filter((p) => POWER_PAD[rail].includes(String(p.rail || "").toLowerCase()) || (rail === "5V" && /^(5v|vin)$/i.test(p.silk)));
      const pad = pads.find((p) => p.side === side);
      const other = pad ? undefined : pads[pads.length - 1];
      const ys = ends.map((e) => e.y);
      const color = POWER_COLOR[rail];
      if (pad) ys.push(L.padY(pad));
      const top = Math.min(...ys);
      out.push(
        <g key={`${side}-${rail}`} opacity="0.85" data-power={rail}>
          <path d={`M ${x} ${top} V ${Math.max(...ys)}`} stroke={color} stroke-width="1.4" fill="none" />
          {ends.map((e, i) => (
            <path key={i} d={`M ${x} ${e.y} H ${e.x}`} stroke={color} stroke-width="1.4" fill="none" />
          ))}
          {pad ? (
            <path d={`M ${L.padX(pad)} ${L.padY(pad)} H ${x}`} stroke={color} stroke-width="1.4" fill="none" stroke-dasharray="5 3" />
          ) : other ? (
            // Pastille de l'autre côté : passage discret sous la carte.
            <path
              d={`M ${x} ${Math.max(...ys)} V ${L.boardY + L.boardH + 4 + idx * 4} H ${other.side === "left" ? L.boardX - 10 - idx * 4 : L.boardX + L.boardW + 10 + idx * 4} V ${L.padY(other)} H ${L.padX(other)}`}
              stroke={color}
              stroke-width="1.4"
              fill="none"
              stroke-dasharray="5 3"
            />
          ) : (
            <text x={x} y={top - 6} text-anchor="middle" fill={color} font-size="12" font-family={FONT} font-weight="700">
              {rail}
            </text>
          )}
        </g>,
      );
    });
  }
  return <>{out}</>;
}

/** Activité en direct (mode diagnostic) : transitions ou octets récents par GPIO. */
export interface PinActivity {
  activity?: Record<number, number>;
  probed?: number[];
}

function DesktopSchema({ g, hover, setHover, showPower, activity, probed = [] }: { g: SchemaGraph; hover: string | null; setHover: (k: string | null) => void; showPower: boolean } & PinActivity) {
  const L = useMemo(() => layoutDesktop(g, probed), [g, probed.join(",")]);
  const chip = chipOf({ platform: g.family === "ESP8266" ? "esp8266" : "esp32", variant: g.chipLabel } as EsphomeModel);
  const all = nets(L);
  // Couloirs : entre la carte et les modules, un par réseau et par côté.
  const lanes = new Map<string, number>();
  const byGap: Record<"left" | "right", Net[]> = { left: [], right: [] };
  for (const n of all) byGap[n.ends[0].side].push(n);
  for (const side of ["left", "right"] as const) {
    const list = byGap[side].sort((a, b) => L.padY(a.pad) - L.padY(b.pad));
    const inner = side === "left" ? L.boardX - 28 : L.boardX + L.boardW + 28;
    const outer = side === "left" ? 20 + MOD_W + 22 : L.viewW - 20 - MOD_W - 22;
    const span = Math.abs(inner - outer);
    const step = Math.min(16, span / Math.max(list.length, 1));
    list.forEach((n, i) => lanes.set(n.key, side === "left" ? outer + i * step : outer - i * step));
  }
  let under = 0;
  return (
    <svg class="board-stage__svg schema-v3" viewBox={`0 0 ${L.viewW} ${L.viewH}`} style={{ width: `${L.viewW}px`, maxWidth: "none" }} role="img" aria-label={t("interactiveBoardV3.wiring_diagram", { boardTitle: L.boardTitle })}>
      {/* Carte */}
      <rect x={L.boardX} y={L.boardY} width={L.boardW} height={L.boardH} rx="10" fill="#14171c" stroke="#2c323c" stroke-width="2" />
      <rect x={L.boardX + 40} y={L.boardY + 14} width={L.boardW - 80} height="36" rx="3" fill="#8b9098" />
      <text x={L.boardX + L.boardW / 2} y={L.boardY + 37} text-anchor="middle" fill="#f8fafc" font-size="13" font-family={FONT} font-weight="700">
        {g.chipLabel}
      </text>
      <text x={L.boardX + L.boardW / 2} y={L.boardY - 12} text-anchor="middle" fill="#334155" font-size="13" font-family={FONT} font-weight="600">
        {L.boardTitle}
      </text>
      <text x={L.boardX + L.boardW / 2} y={L.boardY + L.boardH - 12} text-anchor="middle" fill="#a8a29e" font-size="12" font-family={FONT}>
        USB
      </text>
      {L.pads.map((pad) => {
        const used = g.gpios.includes(pad.gpio as number);
        const x = L.padX(pad);
        const y = L.padY(pad);
        const fill = pad.rail === "gnd" ? "#0f172a" : pad.rail === "3v3" || pad.rail === "5v" ? "#c2410c" : used ? "#f59e0b" : "#a8a29e";
        const warn = pad.gpio != null && used ? pinWarnings(chip, pad.gpio) : [];
        return (
          <g key={pad.id} onMouseEnter={() => pad.gpio != null && setHover(`GPIO${pad.gpio}`)} onMouseLeave={() => setHover(null)}>
            <title>{[pad.silk, pad.gpio != null ? `GPIO${pad.gpio}` : "", ...warn].filter(Boolean).join(" · ")}</title>
            {pad.gpio != null && (activity?.[pad.gpio] ?? 0) > 0 ? (
              <circle cx={x} cy={y} r="12" fill="#22c55e" opacity="0.5" data-active-gpio={pad.gpio}>
                <animate attributeName="opacity" values="0.85;0.1;0.85" dur={(activity?.[pad.gpio] ?? 0) > 20 ? "0.4s" : "1.1s"} repeatCount="indefinite" />
              </circle>
            ) : null}
            <circle
              cx={x}
              cy={y}
              r={used ? 6.5 : 5}
              fill={pad.gpio != null && (activity?.[pad.gpio] ?? 0) > 0 ? "#22c55e" : fill}
              stroke={pad.gpio != null && probed.includes(pad.gpio) ? "#22c55e" : "#57534e"}
              stroke-width={pad.gpio != null && probed.includes(pad.gpio) ? 2.5 : 1.5}
            />
            <text
              x={pad.side === "left" ? x + 12 : x - 12}
              y={y + 4.5}
              text-anchor={pad.side === "left" ? "start" : "end"}
              fill={used ? "#fde68a" : "#d6d3d1"}
              font-size="12"
              font-family={FONT}
              font-weight={used ? "700" : "500"}
            >
              {pad.silk}
              {pad.gpio != null && pad.silk !== `GPIO${pad.gpio}` ? ` ${pad.gpio}` : ""}
            </text>
          </g>
        );
      })}

      {showPower ? <PowerWires L={L} /> : null}

      {/* Fils */}
      {all.map((n) => {
        const p = { x: L.padX(n.pad), y: L.padY(n.pad) };
        const side = n.ends[0].side;
        const lane = lanes.get(n.key) as number;
        const hot = hover === n.label;
        const sameSide = n.pad.side === side;
        let d: string;
        if (sameSide) {
          d = `M ${p.x} ${p.y} H ${lane}`;
        } else {
          // Broche de l'autre côté : sortie courte puis passage sous la carte.
          const out = n.pad.side === "left" ? p.x - 18 - under * 6 : p.x + 18 + under * 6;
          const yUnder = L.boardY + L.boardH + 16 + under * 10;
          under++;
          d = `M ${p.x} ${p.y} H ${out} V ${yUnder} H ${lane}`;
        }
        const ys = n.ends.map((e) => e.y);
        const top = Math.min(...ys, sameSide ? p.y : Infinity);
        const bottom = Math.max(...ys, sameSide ? p.y : -Infinity);
        const startY = sameSide ? p.y : L.boardY + L.boardH + 16 + (under - 1) * 10;
        const vTop = Math.min(top, startY);
        const vBottom = Math.max(bottom, startY);
        return (
          <g key={n.key} onMouseEnter={() => setHover(n.label)} onMouseLeave={() => setHover(null)} opacity={hover && !hot ? 0.35 : 1}>
            <path d={d} fill="none" stroke={n.color} stroke-width={hot ? 4 : 2.6} stroke-linecap="round" />
            <path d={`M ${lane} ${vTop} V ${vBottom}`} fill="none" stroke={n.color} stroke-width={hot ? 4 : 2.6} stroke-linecap="round" />
            {n.ends.map((e, i) => (
              <g key={i}>
                <path d={`M ${lane} ${e.y} H ${e.x}`} fill="none" stroke={n.color} stroke-width={hot ? 4 : 2.6} stroke-linecap="round" />
                {n.ends.length > 1 ? <circle cx={lane} cy={e.y} r="4" fill={n.color} /> : null}
              </g>
            ))}
            {n.ends.length > 1 ? <circle cx={lane} cy={sameSide ? p.y : startY} r="4" fill={n.color} /> : null}
          </g>
        );
      })}

      {/* Modules */}
      {L.modules.map((m) => {
        const shape = m.overlayId ? getComponentShape({ id: m.overlayId } as EspComponent) : null;
        const scale = shape ? Math.min((m.w - 40) / shape.width, 66 / shape.height) : 1;
        return (
          <g key={m.id}>
            <rect x={m.x} y={m.y} width={m.w} height={m.h} rx="12" fill="#ffffff" stroke="#94a3b8" stroke-width="1.5" />
            <text x={m.x + 14} y={m.y + 24} fill="#0f172a" font-size="15" font-weight="700" font-family="DM Sans, sans-serif">
              {m.title.length > 24 ? `${m.title.slice(0, 23)}…` : m.title}
            </text>
            <text x={m.x + 14} y={m.y + 44} fill="#475569" font-size="12" font-family="DM Sans, sans-serif">
              {subtitle(m).slice(0, 34)}
            </text>
            {shape ? (
              <g transform={`translate(${m.x + (m.w - shape.width * scale) / 2}, ${m.y + 54}) scale(${scale})`} dangerouslySetInnerHTML={{ __html: shape.render(0, 0, 1) }} />
            ) : null}
            {m.pins.map((p, i) => {
              const pt = pinPoint(m, i);
              const inside = m.side === "left" ? pt.x - 12 : pt.x + 12;
              const outside = m.side === "left" ? pt.x + 10 : pt.x - 10;
              return (
                <g key={i}>
                  <circle cx={pt.x} cy={pt.y} r="5" fill={color(p)} stroke="#fff" stroke-width="1.5" />
                  <text x={inside} y={pt.y + 4.5} text-anchor={m.side === "left" ? "end" : "start"} fill="#1e293b" font-size="12" font-family={FONT} font-weight="700">
                    {m.side === "left" ? (
                      <>
                        <tspan fill={color(p)}>{p.rail ? (p.rail === "GND" ? "⏚" : p.rail) : p.gpio != null ? `GPIO${p.gpio}` : ""}</tspan>
                        {"  "}
                        {p.label}
                        {p.inverted ? " ⊘" : ""}
                      </>
                    ) : (
                      <>
                        {p.label}
                        {p.inverted ? " ⊘" : ""}
                        {"  "}
                        <tspan fill={color(p)}>{p.rail ? (p.rail === "GND" ? "⏚" : p.rail) : p.gpio != null ? `GPIO${p.gpio}` : ""}</tspan>
                      </>
                    )}
                  </text>
                  {p.rail ? null : p.net || (p.gpio != null && !padFor(L.pads, p.gpio)) ? (
                    <text x={outside} y={pt.y + 4.5} text-anchor={m.side === "left" ? "start" : "end"} fill="#7c3aed" font-size="12" font-family={FONT} font-weight="600">
                      → {p.net || `GPIO${p.gpio}`}
                    </text>
                  ) : null}
                </g>
              );
            })}
            {m.pullup ? (
              <g>
                <rect x={m.x + 12} y={m.y + m.h - 26} width="186" height="18" rx="4" fill="#fef3c7" stroke="#b45309" />
                <text x={m.x + 105} y={m.y + m.h - 13} text-anchor="middle" fill="#92400e" font-size="12" font-family={FONT} font-weight="700">
                  {t("interactiveBoardV3.4_7_k_pull_up_2")}
                </text>
              </g>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

/** Mobile : une fiche par module, fils droits ESP → module, labels 13 px. */
function MobileSchema({ g }: { g: SchemaGraph }) {
  const variant = g.variant ? resolveVariant(g.variant) : null;
  const pads = variant ? variant.pads : genericPads(g.gpios, g.family);
  return (
    <div class="flex flex-col gap-3">
      <p class="text-sm font-semibold">
        {t("interactiveBoardV3.use", { p0: variant?.title || g.chipLabel, length: g.gpios.length, p2: g.gpios.length > 1 ? "s" : "", p3: g.gpios.length > 1 ? "s" : "" })}
      </p>
      {g.modules.map((m) => {
        const h = 64 + m.pins.length * 30;
        return (
          <svg key={m.id} class="board-stage__svg" viewBox={`0 0 360 ${h}`} role="img" aria-label={t("interactiveBoardV3.wiring", { title: m.title })}>
            <rect x="0.5" y="0.5" width="359" height={h - 1} rx="12" fill="#fff" stroke="#cbd5e1" />
            <text x="14" y="24" fill="#0f172a" font-size="16" font-weight="700" font-family="DM Sans, sans-serif">
              {m.title.slice(0, 26)}
            </text>
            <text x="14" y="44" fill="#475569" font-size="13" font-family="DM Sans, sans-serif">
              {subtitle(m).slice(0, 40)}
            </text>
            <text x="14" y="60" fill="#64748b" font-size="12" font-family={FONT}>
              ESP
            </text>
            <text x="346" y="60" text-anchor="end" fill="#64748b" font-size="12" font-family={FONT}>
              {m.title.slice(0, 12)}
            </text>
            {m.pins.map((p, i) => {
              const y = 82 + i * 30;
              const pad = padFor(pads, p.gpio);
              const left = p.rail ? (p.rail === "GND" ? "GND" : p.rail) : p.gpio != null ? `${pad?.silk && pad.silk !== `GPIO${p.gpio}` ? `${pad.silk} · ` : ""}GPIO${p.gpio}` : p.net || "?";
              return (
                <g key={i}>
                  <text x="14" y={y + 5} fill="#0f172a" font-size="13" font-family={FONT} font-weight="700">
                    {left}
                  </text>
                  <line x1="150" y1={y} x2="262" y2={y} stroke={color(p)} stroke-width="3" stroke-linecap="round" stroke-dasharray={p.rail ? "6 4" : undefined} />
                  <circle cx="262" cy={y} r="5" fill={color(p)} />
                  <text x="346" y={y + 5} text-anchor="end" fill="#0f172a" font-size="13" font-family={FONT} font-weight="700">
                    {p.label}
                  </text>
                </g>
              );
            })}
            {m.pullup ? (
              <text x="206" y={h - 8} text-anchor="middle" fill="#92400e" font-size="12" font-family={FONT} font-weight="700">
                {t("interactiveBoardV3.4_7_k_pull_up")}
              </text>
            ) : null}
          </svg>
        );
      })}
    </div>
  );
}

export function InteractiveBoardV3({ model, mobileView, activity, probed }: { model: EsphomeModel; mobileView?: boolean } & PinActivity) {
  const g = useMemo(() => schemaFromModel(model), [model]);
  const [hover, setHover] = useState<string | null>(null);
  const [narrow, setNarrow] = useState(false);
  const [showPower, setShowPower] = useState(g.modules.length <= 3);
  useEffect(() => setShowPower(g.modules.length <= 3), [g.modules.length]);
  useEffect(() => {
    const check = () => setNarrow(window.innerWidth < 720);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);
  const mobile = mobileView ?? narrow;
  if (!g.modules.length) {
    return <p class="rounded-2xl bg-base-200 p-4 text-sm">{t("interactiveBoardV3.no_peripherals_wired_yaml_just", { chipLabel: g.chipLabel })}</p>;
  }
  return (
    <div class="board-stage" data-testid="schema-v3">
      {mobile ? null : (
        <label class="mb-2 flex w-fit cursor-pointer items-center gap-2 text-sm font-medium">
          <input type="checkbox" class="toggle toggle-sm toggle-primary" checked={showPower} onChange={() => setShowPower(!showPower)} />
          {t("interactiveBoardV3.show_power_wiring")}
        </label>
      )}
      {mobile ? <MobileSchema g={g} /> : <DesktopSchema g={g} hover={hover} setHover={setHover} showPower={showPower} activity={activity} probed={probed} />}
      <p class="board-stage__hint">
        {t("interactiveBoardV3.diagram_derived_from_esphome_yaml", { length: g.modules.length, p1: g.modules.length > 1 ? "s" : "", p2: g.buses.map((b) => b.label).join(" · ") || "GPIO directs", p3: mobile ? "" : t("interactiveBoardV3.hover_wire_pin") })}
      </p>
    </div>
  );
}

export { schemaFromModel };

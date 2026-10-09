/** @jsxImportSource preact */
import { ExternalLink, Search } from "lucide-preact";
import { useMemo, useState } from "preact/hooks";
import {
  COMPONENT_CATEGORIES,
  ESPHOME_COMPONENTS_INDEX,
  ESP_COMPONENTS,
  categoryTitle,
  componentById,
  filterComponents,
  wiringTips,
  type ComponentCategory,
  type EspComponent,
  type WirePin,
  type WireRole,
} from "../lib/esp-components";
import {
  WIRE_COLORS,
  findGpioPad,
  layoutMetrics,
  padCenter,
  padsForBoard,
  resolvePadForRole,
  resolvePowerPad,
  type BoardPad,
} from "../lib/esp-pinout";
import { pinLabel, type BoardKind } from "../lib/esp-wiring";
import { resolveVariant, variantsFor, type BoardVariantId } from "../lib/esp-boards";
import type { BoardRef } from "../lib/esp-pinout";

const ROLE_COLOR = WIRE_COLORS;

interface RoutedWire {
  key: string;
  role: WireRole;
  color: string;
  label: string;
  silk: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  padId: string;
  componentName: string;
}

function familyOf(board: BoardRef): BoardKind {
  return resolveVariant(board).family;
}

function gpioOf(wire: WirePin, board: BoardRef): number | undefined {
  return familyOf(board) === "ESP8266" ? wire.gpioEsp8266 : wire.gpioEsp32;
}

function resolveWirePad(board: BoardRef, wire: WirePin): BoardPad | undefined {
  if (wire.role === "vcc") return resolvePowerPad(board, wire.label);
  if (wire.role === "gnd") return resolvePadForRole(board, "gnd");
  const gpio = gpioOf(wire, board);
  if (gpio != null) return findGpioPad(board, gpio) ?? resolvePadForRole(board, wire.role, gpio);
  return resolvePadForRole(board, wire.role, gpio);
}

function buildRoutes(board: BoardRef, components: EspComponent[]): RoutedWire[] {
  const wired = components.filter((c) => c.wires.length > 0);
  const routes: RoutedWire[] = [];
  let moduleIndex = 0;

  for (const component of wired) {
    const moduleX = 390;
    const moduleY = 48 + moduleIndex * (56 + component.wires.length * 18);
    component.wires.forEach((wire, wi) => {
      const pad = resolveWirePad(board, wire);
      if (!pad) return;
      const from = padCenter(board, pad);
      const to = { x: moduleX, y: moduleY + 36 + wi * 16 };
      const gpio = gpioOf(wire, board);
      routes.push({
        key: `${component.id}-${wire.role}-${wi}`,
        role: wire.role,
        color: WIRE_COLORS[wire.role],
        label: wire.label,
        silk: pad.silk + (gpio != null ? ` · ${pinLabel(board, gpio)}` : ""),
        from,
        to,
        padId: pad.id,
        componentName: component.name,
      });
    });
    moduleIndex += 1;
  }
  return routes;
}

function BoardSvg({ board, highlightIds }: { board: BoardRef; highlightIds: Set<string> }) {
  const variant = resolveVariant(board);
  const m = layoutMetrics(board);
  const pads = padsForBoard(board);
  const is8266 = variant.family === "ESP8266";

  return (
    <g>
      <rect x={m.boardX} y={m.boardY} width={m.boardW} height={m.boardH} rx="10" fill="#1e293b" />
      <rect
        x={m.boardX + 8}
        y={m.boardY + 8}
        width={m.boardW - 16}
        height={m.boardH - 16}
        rx="7"
        fill="#334155"
      />
      <text
        x={m.boardX + 16}
        y={m.boardY + 22}
        fill="#e2e8f0"
        font-size="12"
        font-family="Syne, sans-serif"
        font-weight="700"
      >
        {variant.title}
      </text>
      <text
        x={m.boardX + 16}
        y={m.boardY + 36}
        fill="#94a3b8"
        font-size="9"
        font-family="DM Sans, sans-serif"
      >
        {variant.subtitle}
      </text>

      {pads.map((pad) => {
        const c = padCenter(board, pad);
        const hot = highlightIds.has(pad.id);
        const x = pad.side === "left" ? m.leftPadX : m.rightPadX;
        const y = c.y - m.padH / 2;
        const fill =
          pad.rail === "3v3"
            ? "#c2410c"
            : pad.rail === "5v"
              ? "#ea580c"
              : pad.rail === "gnd"
                ? "#0f172a"
                : hot
                  ? "#0d6e63"
                  : "#cbd5e1";
        return (
          <g key={pad.id}>
            <rect
              x={x}
              y={y}
              width={m.padW}
              height={m.padH}
              rx="2"
              fill={fill}
              stroke={hot ? "#5eead4" : "none"}
              stroke-width={hot ? 2 : 0}
            />
            <text
              x={pad.side === "left" ? x + m.padW + 4 : x - 4}
              y={c.y + 3}
              text-anchor={pad.side === "left" ? "start" : "end"}
              fill={hot ? "#5eead4" : "#94a3b8"}
              font-size="8"
              font-family="DM Sans, sans-serif"
              font-weight={hot ? "700" : "500"}
            >
              {pad.silk}
            </text>
          </g>
        );
      })}

      <g class="flash-usb">
        <rect
          x={m.boardX + (m.boardW - m.usbW) / 2}
          y={m.boardY + m.boardH - 4}
          width={m.usbW}
          height={m.usbH}
          rx="3"
          fill="#0ea5e9"
        />
        <text
          x={m.boardX + m.boardW / 2}
          y={m.boardY + m.boardH + 8}
          text-anchor="middle"
          fill="#f0f9ff"
          font-size="9"
          font-family="DM Sans, sans-serif"
          font-weight="600"
        >
          USB
        </text>
      </g>
    </g>
  );
}

export function ComponentWiringSchema({
  board,
  componentIds,
}: {
  board: BoardRef;
  componentIds: string[];
}) {
  const variant = resolveVariant(board);
  const components = componentIds.map(componentById).filter(Boolean) as EspComponent[];
  const wired = components.filter((c) => c.wires.length > 0);
  const m = layoutMetrics(board);
  const routes = buildRoutes(board, wired);
  const highlightIds = new Set(routes.map((r) => r.padId));
  const viewH = Math.max(m.boardY + m.boardH + 40, 48 + wired.reduce((acc, c) => acc + 56 + c.wires.length * 18, 0) + 40);

  if (!wired.length) {
    return (
      <div class="flash-wizard__schema">
        <svg viewBox={`0 0 560 ${m.boardY + m.boardH + 36}`} role="img" aria-label={`Carte ${board} sans périphérique`}>
          <BoardSvg board={board} highlightIds={new Set()} />
          <text x="280" y={m.boardY + 80} fill="#64748b" font-size="12" font-family="DM Sans, sans-serif">
            Aucun module GPIO — USB seul pour flasher.
          </text>
        </svg>
      </div>
    );
  }

  let moduleOffset = 0;

  return (
    <div class="flash-wizard__schema">
      <svg viewBox={`0 0 560 ${viewH}`} role="img" aria-label={`Câblage ${board}`}>
        <BoardSvg board={board} highlightIds={highlightIds} />

        {routes.map((route, index) => {
          const midX = (route.from.x + route.to.x) / 2 + (index % 3) * 6;
          const d = `M ${route.from.x} ${route.from.y} C ${midX} ${route.from.y}, ${midX} ${route.to.y}, ${route.to.x} ${route.to.y}`;
          return (
            <g key={route.key}>
              <path
                d={d}
                fill="none"
                stroke={route.color}
                stroke-width="2.8"
                stroke-linecap="round"
                class={route.role === "data" || route.role === "sda" || route.role === "signal" ? "flash-wire flash-wire--data" : "flash-wire"}
                style={
                  route.role === "data" || route.role === "sda" || route.role === "signal"
                    ? undefined
                    : { strokeDasharray: "none", animation: "none" }
                }
              />
              <circle cx={route.from.x} cy={route.from.y} r="3.5" fill={route.color} class="flash-pulse" />
            </g>
          );
        })}

        {wired.map((component) => {
          const moduleX = 390;
          const moduleY = 48 + moduleOffset;
          const boxH = 40 + component.wires.length * 16;
          moduleOffset += boxH + 16;
          const needsPullup = component.id === "ds18b20" || component.id === "onewire_bus" || component.id === "dht22";
          return (
            <g key={component.id}>
              <rect x={moduleX} y={moduleY} width="150" height={boxH} rx="10" fill="#fff" stroke="#d5dee8" />
              <text x={moduleX + 12} y={moduleY + 18} fill="#0f172a" font-size="12" font-family="Syne, sans-serif" font-weight="700">
                {component.name}
              </text>
              {component.wires.map((wire, wi) => {
                const pad = resolveWirePad(board, wire);
                const gpio = gpioOf(wire, board);
                return (
                  <text
                    key={wire.role + wi}
                    x={moduleX + 12}
                    y={moduleY + 36 + wi * 16}
                    fill={WIRE_COLORS[wire.role]}
                    font-size="10"
                    font-family="DM Sans, sans-serif"
                    font-weight="600"
                  >
                    {wire.label}
                    {pad ? ` ← ${pad.silk}` : ""}
                    {gpio != null && pad?.silk !== String(gpio) ? ` (${pinLabel(board, gpio)})` : ""}
                  </text>
                );
              })}
              {needsPullup ? (
                <text x={moduleX + 12} y={moduleY + boxH - 6} fill="#64748b" font-size="9" font-family="DM Sans, sans-serif">
                  + pull-up 4,7 kΩ DATA↔3V3
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      <p class="mt-2 px-1 text-xs text-base-content/55">
        Schéma fidèle au silkscreen {variant.title} — {variant.source}.
      </p>
    </div>
  );
}

export function ComponentPicker({
  board,
  selected,
  onChange,
  compact,
}: {
  board: BoardKind;
  selected: string[];
  onChange: (ids: string[]) => void;
  compact?: boolean;
}) {
  const [category, setCategory] = useState<ComponentCategory | "all" | "popular">("popular");
  const [query, setQuery] = useState("");

  const list = useMemo(
    () => filterComponents({ board, category, query }),
    [board, category, query],
  );

  function toggle(id: string) {
    if (selected.includes(id)) onChange(selected.filter((x) => x !== id));
    else onChange([...selected, id]);
  }

  const chips: { id: ComponentCategory | "all" | "popular"; title: string }[] = [
    { id: "popular", title: "Populaires" },
    { id: "all", title: "Tous" },
    ...COMPONENT_CATEGORIES.map((c) => ({ id: c.id, title: c.title })),
  ];

  return (
    <div class="flex flex-col gap-3">
      <div class="flex flex-wrap gap-2">
        {chips.map((chip) => (
          <button
            key={chip.id}
            type="button"
            class={`status-pill min-h-10 px-3 ${category === chip.id ? "status-pill-ok" : "status-pill-neutral"}`}
            onClick={() => setCategory(chip.id)}
          >
            {chip.title}
          </button>
        ))}
      </div>

      <label class="relative block">
        <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-base-content/45" aria-hidden="true" />
        <input
          class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100 pl-10"
          placeholder="Rechercher un composant (DS18B20, BME280…)"
          value={query}
          onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
        />
      </label>

      <p class="text-sm text-base-content/65">
        Choisissez vos modules — le guide affiche ensuite le schéma de câblage. Référence complète :{" "}
        <a class="link link-primary inline-flex items-center gap-1" href={ESPHOME_COMPONENTS_INDEX} target="_blank" rel="noreferrer">
          esphome.io/components <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </p>

      <div class={compact ? "tile-grid" : "tile-grid tile-grid-wide"}>
        {list.map((item) => {
          const active = selected.includes(item.id);
          return (
            <button
              key={item.id}
              type="button"
              class={`record-tile text-left ${active ? "is-warn" : ""}`}
              onClick={() => toggle(item.id)}
              aria-pressed={active}
            >
              <div class="record-tile-body">
                <div class="record-tile-head">
                  <div class="record-tile-meta">
                    <span class="record-tile-title">{item.name}</span>
                    <span class="record-tile-hint">
                      {categoryTitle(item.category)} · {item.buses.join(", ")}
                    </span>
                  </div>
                </div>
                <p class="text-sm text-base-content/75">{item.summary}</p>
              </div>
              <span class={`quick-btn ${active ? "quick-btn-primary" : "quick-btn-ghost"}`}>
                {active ? "Sélectionné" : "Ajouter"}
              </span>
            </button>
          );
        })}
      </div>

      {!list.length ? (
        <p class="rounded-2xl bg-base-200/80 px-4 py-6 text-center text-sm text-base-content/65">
          Aucun composant pour cette recherche. Essayez « dallas », « i2c » ou « relais ».
        </p>
      ) : null}

      {selected.length ? (
        <div class="surface flex flex-col gap-2 p-4">
          <p class="font-medium">Sélection ({selected.length})</p>
          <div class="flex flex-wrap gap-2">
            {selected.map((id) => {
              const c = componentById(id);
              return (
                <button key={id} type="button" class="status-pill status-pill-ok min-h-10" onClick={() => toggle(id)}>
                  {c?.name || id} ×
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function WiringGuide({
  board,
  boardId,
  componentIds,
}: {
  board: BoardKind;
  boardId?: BoardVariantId;
  componentIds: string[];
}) {
  const ref: BoardRef = boardId ?? board;
  const tips = wiringTips(componentIds);
  const components = componentIds.map(componentById).filter(Boolean) as EspComponent[];

  return (
    <div class="flex flex-col gap-4">
      <ComponentWiringSchema board={ref} componentIds={componentIds} />

      {components.length ? (
        <div class="flex flex-col gap-3">
          {components.map((c) => (
            <section key={c.id} class="surface p-4">
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 class="font-display text-xl font-semibold">{c.name}</h3>
                  <p class="text-sm text-base-content/65">{c.summary}</p>
                </div>
                <a class="btn btn-ghost btn-sm min-h-10 gap-1 rounded-xl" href={c.docsUrl} target="_blank" rel="noreferrer">
                  Doc ESPHome <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
              {c.wires.length ? (
                <ul class="mt-3 flex flex-col gap-1.5 font-mono text-sm">
                  {c.wires.map((w) => {
                    const gpio = familyOf(ref) === "ESP8266" ? w.gpioEsp8266 : w.gpioEsp32;
                    const pad = gpio != null ? resolveVariant(ref).pads.find((item) => item.gpio === gpio) : undefined;
                    return (
                      <li key={w.role + w.label} class="rounded-xl bg-base-200/70 px-3 py-2">
                        <span style={{ color: ROLE_COLOR[w.role] }}>{w.label}</span>
                        {pad ? ` · ${pad.silk}` : ""}
                        {gpio != null ? ` · ${pinLabel(board, gpio)}` : ""}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p class="mt-2 text-sm text-base-content/65">Pas de câblage GPIO — réglage logiciel uniquement.</p>
              )}
            </section>
          ))}
        </div>
      ) : (
        <p class="text-sm text-base-content/65">Aucun composant : vous pouvez flasher un nœud générique (heartbeat / MQTT).</p>
      )}

      {tips.length ? (
        <ul class="surface list-disc space-y-1 p-4 pl-8 text-sm text-base-content/80">
          {tips.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Catalogue plein écran (page Flotte → Composants). */
export function ComponentsCatalog() {
  const [board, setBoard] = useState<BoardKind>("ESP32");
  const [boardId, setBoardId] = useState<BoardVariantId>("esp32-devkit-v1-30");
  const [selected, setSelected] = useState<string[]>(["wifi", "mqtt", "ds18b20"]);

  return (
    <div class="flex flex-col gap-6">
      <div class="flex flex-wrap gap-2">
        {(["ESP32", "ESP8266"] as BoardKind[]).map((kind) => (
          <button
            key={kind}
            type="button"
            class={`btn min-h-11 rounded-2xl ${board === kind ? "btn-primary" : "btn-outline"}`}
            onClick={() => {
              setBoard(kind);
              setBoardId(kind === "ESP8266" ? "esp8266-nodemcu" : "esp32-devkit-v1-30");
            }}
          >
            {kind}
          </button>
        ))}
        <select
          class="select select-bordered min-h-11 bg-base-100"
          value={boardId}
          onChange={(event) => setBoardId((event.currentTarget as HTMLSelectElement).value as BoardVariantId)}
        >
          {variantsFor(board).map((item) => (
            <option key={item.id} value={item.id}>{item.title}</option>
          ))}
        </select>
        <a class="btn btn-outline min-h-11 rounded-2xl" href="/flotte/flash">
          Continuer vers le flash
        </a>
      </div>

      <ComponentPicker board={board} selected={selected} onChange={setSelected} />
      <WiringGuide board={board} boardId={boardId} componentIds={selected} />

      <p class="text-xs text-base-content/55">
        Catalogue DevForgeESP ({ESP_COMPONENTS.length} modules guidés). Les fiches détaillées restent sur{" "}
        <a class="link" href={ESPHOME_COMPONENTS_INDEX} target="_blank" rel="noreferrer">
          ESPHome Components
        </a>
        .
      </p>
    </div>
  );
}

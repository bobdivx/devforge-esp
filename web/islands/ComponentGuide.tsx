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
} from "../lib/esp-components";
import { pinLabel, type BoardKind } from "../lib/esp-wiring";

const ROLE_COLOR: Record<string, string> = {
  vcc: "#c2410c",
  gnd: "#0f172a",
  data: "#0d6e63",
  sda: "#0369a1",
  scl: "#7c3aed",
  tx: "#b45309",
  rx: "#0f766e",
  signal: "#0d6e63",
  pwm: "#be123c",
  cs: "#475569",
};

export function ComponentWiringSchema({
  board,
  componentIds,
}: {
  board: BoardKind;
  componentIds: string[];
}) {
  const components = componentIds.map(componentById).filter(Boolean) as EspComponent[];
  const primary = components.find((c) => c.wires.length > 0) || components[0];
  const is8266 = board === "ESP8266";

  if (!primary || primary.wires.length === 0) {
    return (
      <div class="flash-wizard__schema" aria-hidden="true">
        <svg viewBox="0 0 520 200" role="img">
          <rect x="36" y="36" width={is8266 ? 168 : 178} height="128" rx="14" fill="#1e293b" />
          <rect x="46" y="46" width={is8266 ? 148 : 158} height="108" rx="10" fill="#334155" />
          <text x="58" y="72" fill="#e2e8f0" font-size="13" font-family="Syne, sans-serif" font-weight="700">
            {board}
          </text>
          <text x="58" y="98" fill="#94a3b8" font-size="12" font-family="DM Sans, sans-serif">
            USB uniquement — aucun périphérique
          </text>
          <g class="flash-usb">
            <rect x={is8266 ? 92 : 98} y="148" width="56" height="18" rx="4" fill="#0ea5e9" />
            <text x={is8266 ? 104 : 110} y="161" fill="#f0f9ff" font-size="10" font-family="DM Sans, sans-serif" font-weight="600">
              USB
            </text>
          </g>
        </svg>
      </div>
    );
  }

  const wires = primary.wires;
  const height = 220 + wires.length * 8;

  return (
    <div class="flash-wizard__schema" aria-hidden="true">
      <svg viewBox={`0 0 520 ${height}`} role="img">
        <rect x="36" y="36" width={is8266 ? 168 : 178} height="150" rx="14" fill="#1e293b" />
        <rect x="46" y="46" width={is8266 ? 148 : 158} height="130" rx="10" fill="#334155" />
        <text x="58" y="72" fill="#e2e8f0" font-size="13" font-family="Syne, sans-serif" font-weight="700">
          {board}
        </text>
        <text x="58" y="92" fill="#94a3b8" font-size="11" font-family="DM Sans, sans-serif">
          {components.map((c) => c.name).join(" · ")}
        </text>

        {wires.map((wire, index) => {
          const gpio = is8266 ? wire.gpioEsp8266 : wire.gpioEsp32;
          const y = 70 + index * 22;
          const color = ROLE_COLOR[wire.role] || "#0d6e63";
          return (
            <g key={wire.role + index}>
              <circle class="flash-pulse" cx={is8266 ? 205 : 215} cy={y} r="6" fill={color} />
              <path
                class="flash-wire"
                d={`M${is8266 ? 205 : 215} ${y} C 280 ${y}, 310 ${100 + index * 18}, 360 ${100 + index * 18}`}
                stroke={color}
                stroke-width="3"
                fill="none"
              />
              <text x={is8266 ? 224 : 234} y={y + 4} fill={color} font-size="11" font-family="DM Sans, sans-serif" font-weight="600">
                {gpio != null ? pinLabel(board, gpio) : wire.role.toUpperCase()}
              </text>
            </g>
          );
        })}

        <g>
          <rect x="360" y="70" width="130" height={Math.max(90, 40 + wires.length * 18)} rx="12" fill="#fff" stroke="#d5dee8" />
          <text x="374" y="96" fill="#0f172a" font-size="13" font-family="Syne, sans-serif" font-weight="700">
            {primary.name}
          </text>
          {wires.map((wire, index) => (
            <text
              key={`w${index}`}
              x="374"
              y={118 + index * 16}
              fill={ROLE_COLOR[wire.role] || "#334155"}
              font-size="11"
              font-family="DM Sans, sans-serif"
              font-weight="600"
            >
              {wire.label}
            </text>
          ))}
        </g>
      </svg>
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

export function WiringGuide({ board, componentIds }: { board: BoardKind; componentIds: string[] }) {
  const tips = wiringTips(componentIds);
  const components = componentIds.map(componentById).filter(Boolean) as EspComponent[];

  return (
    <div class="flex flex-col gap-4">
      <ComponentWiringSchema board={board} componentIds={componentIds} />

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
                    const gpio = board === "ESP8266" ? w.gpioEsp8266 : w.gpioEsp32;
                    return (
                      <li key={w.role + w.label} class="rounded-xl bg-base-200/70 px-3 py-2">
                        <span style={{ color: ROLE_COLOR[w.role] }}>{w.label}</span>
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
  const [selected, setSelected] = useState<string[]>(["wifi", "mqtt", "ds18b20"]);

  return (
    <div class="flex flex-col gap-6">
      <div class="flex flex-wrap gap-2">
        {(["ESP32", "ESP8266"] as BoardKind[]).map((kind) => (
          <button
            key={kind}
            type="button"
            class={`btn min-h-11 rounded-2xl ${board === kind ? "btn-primary" : "btn-outline"}`}
            onClick={() => setBoard(kind)}
          >
            {kind}
          </button>
        ))}
        <a class="btn btn-outline min-h-11 rounded-2xl" href="/flotte/flash">
          Continuer vers le flash
        </a>
      </div>

      <ComponentPicker board={board} selected={selected} onChange={setSelected} />
      <WiringGuide board={board} componentIds={selected} />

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

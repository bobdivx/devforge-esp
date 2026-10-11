/** @jsxImportSource preact */
import { useEffect, useRef, useState } from "preact/hooks";
import type { EspComponent, WireRole } from "../lib/esp-components";
import { resolveVariant, type BoardPad } from "../lib/esp-boards";
import { WIRE_COLORS, type BoardRef } from "../lib/esp-pinout";
import type { BoardKind } from "../lib/esp-wiring";
import { getComponentShape, genericComponentShape, type ComponentPin } from "../lib/component-shapes";

export interface LiveWire {
  key: string;
  role: WireRole;
  color: string;
  label: string;
  componentId: string;
  componentName: string;
  componentPinId: string;
  padId: string;
  bend: { x: number; y: number };
  animated?: boolean;
}

interface PlacedComponent {
  component: EspComponent;
  x: number;
  y: number;
  pins: ComponentPin[];
}

interface HoverInfo {
  pad?: BoardPad;
  componentPin?: { component: EspComponent; pin: ComponentPin };
  x: number;
  y: number;
}

function familyOf(board: BoardRef): BoardKind {
  return resolveVariant(board).family;
}

export function pinFacts(family: BoardKind, gpio: number | undefined, silk: string): string[] {
  if (gpio == null) {
    if (/en|rst/i.test(silk)) return ["Reset / chip enable", "Niveau bas = reset"];
    if (/3v/i.test(silk)) return ["Sortie régulée 3,3 V", "Ne pas y injecter du 5 V"];
    if (/vin|5v/i.test(silk)) return ["Entrée 5 V (USB ou alim)", "Pas une sortie GPIO"];
    return ["Masse"];
  }
  if (family === "ESP8266") {
    const map: Record<number, string[]> = {
      16: ["D0 · GPIO16", "Réveil deep-sleep", "Pas d'interruption"],
      5: ["D1 · GPIO5", "I²C SCL courant"],
      4: ["D2 · GPIO4", "I²C SDA courant"],
      0: ["D3 · GPIO0", "Strap flash : bas au boot = download"],
      2: ["D4 · GPIO2", "Strap : doit être haut au boot", "LED intégrée souvent"],
      14: ["D5 · GPIO14", "SPI SCK"],
      12: ["D6 · GPIO12", "SPI MISO"],
      13: ["D7 · GPIO13", "SPI MOSI"],
      15: ["D8 · GPIO15", "Strap : doit être bas au boot"],
      3: ["RX · GPIO3", "UART0 — éviter si logs USB"],
      1: ["TX · GPIO1", "UART0 — éviter si logs USB"],
      17: ["A0", "ADC 0–1 V seulement", "Pas un GPIO digital"],
    };
    return map[gpio] ?? [`GPIO ${gpio}`];
  }
  const lines = [`GPIO ${gpio}`];
  if ([34, 35, 36, 39].includes(gpio)) lines.push("Entrée seule — pas de sortie, pas de pull interne");
  if (gpio === 36) lines.push("VP · ADC1_CH0");
  if (gpio === 39) lines.push("VN · ADC1_CH3");
  if (gpio === 34) lines.push("ADC1_CH6");
  if (gpio === 35) lines.push("ADC1_CH7");
  if ([32, 33].includes(gpio)) lines.push("ADC1 · touch · sortie OK");
  if ([25, 26].includes(gpio)) lines.push(gpio === 25 ? "DAC1 · ADC2" : "DAC2 · ADC2");
  if ([0, 2, 5, 12, 15].includes(gpio)) lines.push("Broche de boot — éviter un niveau forcé au démarrage");
  if (gpio === 1) lines.push("TX0 · UART de programmation");
  if (gpio === 3) lines.push("RX0 · UART de programmation");
  if (gpio === 16) lines.push("RX2 · UART2");
  if (gpio === 17) lines.push("TX2 · UART2");
  if (gpio === 21) lines.push("I²C SDA par défaut");
  if (gpio === 22) lines.push("I²C SCL par défaut");
  if (gpio === 23) lines.push("VSPI MOSI");
  if (gpio === 19) lines.push("VSPI MISO");
  if (gpio === 18) lines.push("VSPI SCK");
  if (gpio === 5) lines.push("VSPI CS");
  if ([6, 7, 8, 9, 10, 11].includes(gpio)) lines.push("Relié à la flash — ne pas utiliser");
  return lines;
}

function scene(board: BoardRef) {
  const variant = resolveVariant(board);
  const pads = variant.pads;
  const maxRow = Math.max(...pads.map((p) => p.row), 1);
  const pitch = 22;
  const boardX = 78;
  const boardY = 36;
  const boardW = variant.family === "ESP8266" && variant.id === "esp8266-d1-mini" ? 168 : 210;
  const boardH = 54 + maxRow * pitch + 46;
  const leftX = boardX - 14;
  const rightX = boardX + boardW - 2;
  const firstY = boardY + 46;
  return { variant, pads, pitch, boardX, boardY, boardW, boardH, leftX, rightX, firstY };
}

function padPoint(board: BoardRef, pad: BoardPad) {
  const s = scene(board);
  const y = s.firstY + pad.row * s.pitch;
  const x = pad.side === "left" ? s.leftX + 8 : s.rightX + 8;
  return { x, y, s };
}

function clientToSvg(svg: SVGSVGElement, clientX: number, clientY: number) {
  const point = svg.createSVGPoint();
  point.x = clientX;
  point.y = clientY;
  const ctm = svg.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };
  const mapped = point.matrixTransform(ctm.inverse());
  return { x: mapped.x, y: mapped.y };
}

export function InteractiveBoardV2({
  board,
  components,
  wires,
  onWires,
}: {
  board: BoardRef;
  components: EspComponent[];
  wires: LiveWire[];
  onWires: (next: LiveWire[]) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [animOffset, setAnimOffset] = useState(0);
  const drag = useRef<null | { key: string; kind: "bend" | "end" | "component" }>(null);
  const s = scene(board);
  
  // Placer les composants à droite de la carte
  const [placedComponents, setPlacedComponents] = useState<PlacedComponent[]>([]);
  
  useEffect(() => {
    let yOffset = 80;
    const placed: PlacedComponent[] = [];
    
    for (const component of components.filter(c => c.wires.length > 0)) {
      const shape = getComponentShape(component) || genericComponentShape(component);
      placed.push({
        component,
        x: 560,
        y: yOffset,
        pins: shape.pins,
      });
      yOffset += shape.height + 24;
    }
    
    setPlacedComponents(placed);
  }, [components]);

  const viewH = Math.max(s.boardY + s.boardH + 28, placedComponents.length > 0 
    ? placedComponents[placedComponents.length - 1].y + 80 
    : 400);

  useEffect(() => {
    // Animation des fils : on annule bien la DERNIÈRE frame demandée au démontage.
    let frame = 0;
    let last = 0;
    const tick = (now: number) => {
      if (now - last > 50) {
        last = now;
        setAnimOffset((prev) => (prev + 1) % 20);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  function nearestPad(x: number, y: number): BoardPad | null {
    let best: BoardPad | null = null;
    let bestD = 26;
    for (const pad of s.pads) {
      const p = padPoint(board, pad);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestD) {
        best = pad;
        bestD = d;
      }
    }
    return best;
  }

  useEffect(() => {
    function move(event: PointerEvent) {
      const svg = svgRef.current;
      const current = drag.current;
      if (!svg || !current) return;
      const pos = clientToSvg(svg, event.clientX, event.clientY);
      
      if (current.kind === "component") {
        // Déplacer le composant
        setPlacedComponents(prev => prev.map(pc => {
          if (pc.component.id === current.key) {
            return { ...pc, x: pos.x - 20, y: pos.y - 20 };
          }
          return pc;
        }));
      } else {
        onWires(
          wires.map((wire) => {
            if (wire.key !== current.key) return wire;
            if (current.kind === "bend") return { ...wire, bend: pos };
            const pad = nearestPad(pos.x, pos.y);
            return pad ? { ...wire, padId: pad.id } : wire;
          }),
        );
      }
    }
    function up() {
      drag.current = null;
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [wires, onWires, board]);

  const hoveredPad = hover?.pad;
  const hoveredPin = hover?.componentPin;
  const facts = hoveredPad 
    ? pinFacts(familyOf(board), hoveredPad.gpio, hoveredPad.silk)
    : hoveredPin
    ? [`${hoveredPin.component.name}`, `Broche ${hoveredPin.pin.label}`, `Rôle: ${hoveredPin.pin.role}`]
    : [];

  return (
    <div class="board-stage">
      <svg
        ref={svgRef}
        class="board-stage__svg"
        viewBox={`0 0 760 ${viewH}`}
        role="img"
        aria-label={`Pinout ${s.variant.title}`}
      >
        {/* Carte ESP */}
        <rect x={s.boardX} y={s.boardY} width={s.boardW} height={s.boardH} rx="8" fill="#14171c" stroke="#2c323c" />
        <rect x={s.boardX + 18} y={s.boardY + 18} width={s.boardW - 36} height="28" rx="2" fill="#c8ccd1" />
        <text x={s.boardX + s.boardW / 2} y={s.boardY + 36} text-anchor="middle" fill="#1e293b" font-size="9" font-family="ui-monospace, monospace">
          {s.variant.modules[0]}
        </text>
        <rect x={s.boardX + 34} y={s.boardY + 58} width={s.boardW - 68} height={Math.min(78, s.boardH * 0.28)} rx="3" fill="#8b9098" />
        <rect x={s.boardX + 40} y={s.boardY + 64} width={s.boardW - 80} height={Math.min(66, s.boardH * 0.24)} rx="2" fill="#6e747c" />
        <text x={s.boardX + s.boardW / 2} y={s.boardY + 100} text-anchor="middle" fill="#e8eaed" font-size="10" font-family="ui-monospace, monospace">
          {s.variant.family}
        </text>
        <rect
          x={s.boardX + s.boardW / 2 - 22}
          y={s.boardY + s.boardH - 10}
          width="44"
          height="16"
          rx="2"
          fill="#d6d3d1"
          stroke="#78716c"
        />
        <text x={s.boardX + s.boardW / 2} y={s.boardY + s.boardH + 2} text-anchor="middle" fill="#44403c" font-size="8" font-family="ui-monospace, monospace">
          USB
        </text>
        <text x={s.boardX + 10} y={s.boardY + 14} fill="#e7e5e4" font-size="9" font-family="ui-monospace, monospace">
          {s.variant.title}
        </text>

        {/* Pads ESP */}
        {s.pads.map((pad) => {
          const p = padPoint(board, pad);
          const hot = wires.some((wire) => wire.padId === pad.id) || hoveredPad?.id === pad.id;
          const fill = pad.rail === "gnd" ? "#1c1917" : pad.rail === "3v3" || pad.rail === "5v" ? "#c2410c" : "#e7c27a";
          const labelX = pad.side === "left" ? p.x - 16 : p.x + 16;
          return (
            <g
              key={pad.id}
              class="board-pin"
              onMouseEnter={() => setHover({ pad, x: p.x, y: p.y })}
              onMouseLeave={() => setHover((cur) => (cur?.pad?.id === pad.id ? null : cur))}
            >
              <circle cx={p.x} cy={p.y} r="11" fill="transparent" />
              <circle cx={p.x} cy={p.y} r={hot ? 6.5 : 5} fill={fill} stroke={hot ? "#5eead4" : "#78716c"} stroke-width={hot ? 2 : 1} />
              <text
                x={labelX}
                y={p.y + 3}
                text-anchor={pad.side === "left" ? "end" : "start"}
                fill={hot ? "#0f766e" : "#44403c"}
                font-size="10"
                font-family="ui-monospace, monospace"
                font-weight="650"
              >
                {pad.silk}
                {pad.gpio != null ? `  ${pad.gpio}` : ""}
              </text>
            </g>
          );
        })}

        {/* Périphériques */}
        {placedComponents.map((pc) => {
          const shape = getComponentShape(pc.component) || genericComponentShape(pc.component);
          return (
            <g
              key={pc.component.id}
              onMouseDown={(event) => {
                event.preventDefault();
                drag.current = { key: pc.component.id, kind: "component" };
              }}
              class="cursor-move"
            >
              <g dangerouslySetInnerHTML={{ __html: shape.render(pc.x, pc.y) }} />
              
              {/* Labels des pins */}
              {pc.pins.map(pin => {
                const pinX = pc.x + pin.x;
                const pinY = pc.y + pin.y;
                const connectedWire = wires.find(w => 
                  w.componentId === pc.component.id && w.componentPinId === pin.id
                );
                const hot = connectedWire != null;
                
                return (
                  <g
                    key={pin.id}
                    onMouseEnter={() => setHover({ componentPin: { component: pc.component, pin }, x: pinX, y: pinY })}
                    onMouseLeave={() => setHover((cur) => {
                      if (cur?.componentPin?.pin.id === pin.id) return null;
                      return cur;
                    })}
                  >
                    <circle cx={pinX} cy={pinY} r="8" fill="transparent" />
                    {hot && (
                      <circle cx={pinX} cy={pinY} r="4" fill={WIRE_COLORS[pin.role]} opacity="0.5" />
                    )}
                    <text
                      x={pinX}
                      y={pinY + 12}
                      text-anchor="middle"
                      fill={hot ? "#0f766e" : "#64748b"}
                      font-size="7"
                      font-family="ui-monospace, monospace"
                      font-weight={hot ? "700" : "500"}
                    >
                      {pin.label}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        })}

        {/* Câbles */}
        {wires.map((wire) => {
          const pad = s.pads.find((item) => item.id === wire.padId);
          const placed = placedComponents.find(pc => pc.component.id === wire.componentId);
          const pin = placed?.pins.find(p => p.id === wire.componentPinId);
          
          if (!pad || !placed || !pin) return null;
          
          const from = padPoint(board, pad);
          const to = { x: placed.x + pin.x, y: placed.y + pin.y };
          const d = `M ${from.x} ${from.y} Q ${wire.bend.x} ${wire.bend.y} ${to.x} ${to.y}`;
          const isDataWire = wire.animated || wire.role === "data" || wire.role === "sda" || wire.role === "scl";
          
          return (
            <g key={wire.key}>
              <path d={d} fill="none" stroke={wire.color} stroke-width="7" stroke-opacity="0.18" />
              <path 
                d={d} 
                fill="none" 
                stroke={wire.color} 
                stroke-width="2.6" 
                stroke-linecap="round"
                stroke-dasharray={isDataWire ? "6 4" : undefined}
                stroke-dashoffset={isDataWire ? -animOffset : undefined}
              />
              <circle
                cx={from.x}
                cy={from.y}
                r="7"
                fill={wire.color}
                class="wire-handle"
                onPointerDown={(event) => {
                  event.preventDefault();
                  drag.current = { key: wire.key, kind: "end" };
                }}
              />
              <circle
                cx={wire.bend.x}
                cy={wire.bend.y}
                r="6"
                fill="#fff"
                stroke={wire.color}
                stroke-width="2"
                class="wire-handle"
                onPointerDown={(event) => {
                  event.preventDefault();
                  drag.current = { key: wire.key, kind: "bend" };
                }}
              />
            </g>
          );
        })}

        {/* Tooltip hover */}
        {hover && facts.length > 0 ? (
          <g pointer-events="none">
            <rect x={hover.x + 14} y={hover.y - 28} width="168" height={18 + facts.length * 14} rx="6" fill="#0f172a" opacity="0.94" />
            {facts.map((line, index) => (
              <text key={line} x={hover.x + 24} y={hover.y - 12 + index * 14} fill="#f8fafc" font-size="10" font-family="ui-monospace, monospace">
                {line}
              </text>
            ))}
          </g>
        ) : null}
      </svg>
      <p class="board-stage__hint">
        Survoler une broche ESP ou périphérique pour infos. Glisser les câbles (points) ou les périphériques entiers.
      </p>
    </div>
  );
}

export function wiresFromComponentsV2(
  board: BoardRef,
  components: EspComponent[],
  resolvePad: (wire: EspComponent["wires"][number]) => BoardPad | undefined,
): LiveWire[] {
  const wires: LiveWire[] = [];
  
  for (const component of components.filter((item) => item.wires.length > 0)) {
    const shape = getComponentShape(component) || genericComponentShape(component);
    
    component.wires.forEach((wire, index) => {
      const pad = resolvePad(wire);
      if (!pad) return;
      
      const pin = shape.pins[index];
      if (!pin) return;
      
      const from = padPoint(board, pad);
      const to = { x: 560 + pin.x, y: 80 + pin.y };
      
      wires.push({
        key: `${component.id}-${wire.role}-${index}`,
        role: wire.role,
        color: WIRE_COLORS[wire.role],
        label: `${component.name} · ${wire.label}`,
        componentId: component.id,
        componentName: component.name,
        componentPinId: pin.id,
        padId: pad.id,
        bend: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 - 20 },
        animated: wire.role === "data" || wire.role === "sda" || wire.role === "scl",
      });
    });
  }
  
  return wires;
}

export function useLiveWiresV2(initial: LiveWire[]) {
  const [wires, setWires] = useState(initial);
  const signature = initial.map((wire) => wire.key + wire.padId + wire.componentPinId).join("|");
  useEffect(() => {
    setWires(initial);
  }, [signature]);
  return [wires, setWires] as const;
}

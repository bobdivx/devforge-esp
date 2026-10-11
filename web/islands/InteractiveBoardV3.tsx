/** @jsxImportSource preact */
import { useEffect, useRef, useState } from "preact/hooks";
import type { EspComponent, WireRole } from "../lib/esp-components";
import { resolveVariant, type BoardPad } from "../lib/esp-boards";
import { WIRE_COLORS, type BoardRef } from "../lib/esp-pinout";
import type { BoardKind } from "../lib/esp-wiring";
import { getComponentShape, genericComponentShape, type ComponentPin, type ComponentShape } from "../lib/component-shapes";

export interface LiveWire {
  key: string;
  role: WireRole;
  color: string;
  label: string;
  componentId: string;
  componentName: string;
  componentPinId: string;
  padId: string;
  path: string;
  animated?: boolean;
}

interface PlacedComponent {
  component: EspComponent;
  shape: ComponentShape;
  x: number;
  y: number;
  side: "left" | "right";
}

interface HoverInfo {
  type: "pad" | "pin";
  pad?: BoardPad;
  component?: EspComponent;
  pin?: ComponentPin;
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
  return { x, y };
}

/** Routage Manhattan avec rayons orthogonaux */
function manhattanPath(
  from: { x: number; y: number },
  to: { x: number; y: number },
  side: "left" | "right",
  radius = 8
): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  
  // Sortie horizontale de 20px depuis l'ESP
  const exitOffset = side === "left" ? -20 : 20;
  const mid1X = from.x + exitOffset;
  
  // Entrée horizontale de 20px vers le périphérique
  const entryOffset = -20;
  const mid2X = to.x + entryOffset;
  
  if (Math.abs(dy) < 4) {
    // Ligne presque horizontale directe
    return `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
  }
  
  // Manhattan : sortie H → virage → V → virage → entrée H
  const path: string[] = [];
  path.push(`M ${from.x} ${from.y}`);
  
  // Sortie horizontale
  if (Math.abs(exitOffset) > radius) {
    path.push(`L ${mid1X - Math.sign(exitOffset) * radius} ${from.y}`);
  }
  
  // Premier virage
  const corner1Y = from.y + Math.sign(dy) * radius;
  if (Math.abs(dy) > radius) {
    path.push(`Q ${mid1X} ${from.y} ${mid1X} ${corner1Y}`);
  }
  
  // Segment vertical
  const corner2Y = to.y - Math.sign(dy) * radius;
  if (Math.abs(corner2Y - corner1Y) > 1) {
    path.push(`L ${mid1X} ${corner2Y}`);
  }
  
  // Deuxième virage vers l'entrée
  if (Math.abs(mid2X - mid1X) > radius) {
    path.push(`Q ${mid1X} ${to.y} ${mid1X + Math.sign(mid2X - mid1X) * radius} ${to.y}`);
    path.push(`L ${mid2X} ${to.y}`);
  } else {
    path.push(`L ${mid1X} ${to.y}`);
  }
  
  // Entrée horizontale finale
  path.push(`L ${to.x} ${to.y}`);
  
  return path.join(" ");
}

/** Place les composants intelligemment selon les broches utilisées */
function placeComponents(
  board: BoardRef,
  components: EspComponent[],
  pads: BoardPad[]
): PlacedComponent[] {
  const s = scene(board);
  const placed: PlacedComponent[] = [];
  
  // Échelle : chaque composant fait au moins 50% de la hauteur de la carte
  const minComponentHeight = s.boardH * 0.5;
  const componentScale = 4.0; // Agrandir x4 pour lisibilité
  
  for (const component of components.filter(c => c.wires.length > 0)) {
    const shape = getComponentShape(component) || genericComponentShape(component);
    
    // Déterminer le côté selon les broches ESP utilisées
    let leftCount = 0;
    let rightCount = 0;
    let avgY = 0;
    
    for (const wire of component.wires) {
      // Trouver le pad correspondant (simplifié pour cette première passe)
      const matchingPad = pads.find(p => {
        if (wire.role === "vcc") return p.rail === "3v3" || p.rail === "5v";
        if (wire.role === "gnd") return p.rail === "gnd";
        const gpio = familyOf(board) === "ESP8266" ? wire.gpioEsp8266 : wire.gpioEsp32;
        return p.gpio === gpio;
      });
      
      if (matchingPad) {
        const pt = padPoint(board, matchingPad);
        avgY += pt.y;
        if (matchingPad.side === "left") leftCount++;
        else rightCount++;
      }
    }
    
    avgY /= component.wires.length;
    const side = leftCount > rightCount ? "left" : "right";
    
    // Position X selon le côté
    const baseX = side === "left" 
      ? s.boardX - 180
      : s.boardX + s.boardW + 40;
    
    placed.push({
      component,
      shape,
      x: baseX,
      y: avgY - (shape.height * componentScale) / 2,
      side,
    });
  }
  
  // Trier par Y pour éviter chevauchements
  placed.sort((a, b) => a.y - b.y);
  
  // Répartir verticalement avec espacement
  let currentY = s.boardY + 40;
  for (const pc of placed) {
    pc.y = currentY;
    currentY += pc.shape.height * componentScale + 30;
  }
  
  return placed;
}

export function InteractiveBoardV3({
  board,
  components,
  wires,
  onWires,
  mobileView = false,
}: {
  board: BoardRef;
  components: EspComponent[];
  wires: LiveWire[];
  onWires: (next: LiveWire[]) => void;
  mobileView?: boolean;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [animOffset, setAnimOffset] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  
  const s = scene(board);
  const componentScale = 4.0;
  
  const placedComponents = placeComponents(board, components, s.pads);
  
  const viewH = Math.max(
    s.boardY + s.boardH + 60,
    placedComponents.length > 0
      ? placedComponents[placedComponents.length - 1].y + 120
      : 400
  );
  
  const viewW = mobileView ? 760 : 1200;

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

  const hoveredWire = hover && wires.find(w => 
    (hover.type === "pad" && w.padId === hover.pad?.id) ||
    (hover.type === "pin" && w.componentId === hover.component?.id && w.componentPinId === hover.pin?.id)
  );

  const facts = hover?.type === "pad" && hover.pad
    ? pinFacts(familyOf(board), hover.pad.gpio, hover.pad.silk)
    : hover?.type === "pin" && hover.component && hover.pin
    ? [`${hover.component.name}`, `${hover.pin.label}`, `Rôle: ${hover.pin.role}`]
    : [];

  return (
    <div class="board-stage">
      <svg
        ref={svgRef}
        class="board-stage__svg"
        viewBox={`0 0 ${viewW} ${viewH}`}
        role="img"
        aria-label={`Pinout ${s.variant.title}`}
        style={mobileView ? { touchAction: "pan-x pan-y pinch-zoom" } : undefined}
      >
        {/* Carte ESP */}
        <g id="esp-board">
          <rect x={s.boardX} y={s.boardY} width={s.boardW} height={s.boardH} rx="8" fill="#14171c" stroke="#2c323c" stroke-width="2"/>
          <rect x={s.boardX + 18} y={s.boardY + 18} width={s.boardW - 36} height="28" rx="2" fill="#c8ccd1" />
          <text x={s.boardX + s.boardW / 2} y={s.boardY + 36} text-anchor="middle" fill="#1e293b" font-size="10" font-family="ui-monospace, monospace" font-weight="600">
            {s.variant.modules[0]}
          </text>
          <rect x={s.boardX + 34} y={s.boardY + 58} width={s.boardW - 68} height={Math.min(78, s.boardH * 0.28)} rx="3" fill="#8b9098" />
          <rect x={s.boardX + 40} y={s.boardY + 64} width={s.boardW - 80} height={Math.min(66, s.boardH * 0.24)} rx="2" fill="#6e747c" />
          <text x={s.boardX + s.boardW / 2} y={s.boardY + 100} text-anchor="middle" fill="#e8eaed" font-size="12" font-family="ui-monospace, monospace" font-weight="600">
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
          <text x={s.boardX + s.boardW / 2} y={s.boardY + s.boardH + 2} text-anchor="middle" fill="#44403c" font-size="9" font-family="ui-monospace, monospace" font-weight="600">
            USB
          </text>
          <text x={s.boardX + 10} y={s.boardY + 14} fill="#e7e5e4" font-size="10" font-family="ui-monospace, monospace">
            {s.variant.title}
          </text>
        </g>

        {/* Pads ESP */}
        {s.pads.map((pad) => {
          const p = padPoint(board, pad);
          const hot = hoveredWire?.padId === pad.id || hover?.pad?.id === pad.id;
          const fill = pad.rail === "gnd" ? "#1c1917" : pad.rail === "3v3" || pad.rail === "5v" ? "#c2410c" : "#e7c27a";
          const labelX = pad.side === "left" ? p.x - 18 : p.x + 18;
          return (
            <g
              key={pad.id}
              class="board-pin"
              onMouseEnter={() => setHover({ type: "pad", pad, x: p.x, y: p.y })}
              onMouseLeave={() => setHover((cur) => (cur?.pad?.id === pad.id ? null : cur))}
            >
              <circle cx={p.x} cy={p.y} r="12" fill="transparent" />
              <circle cx={p.x} cy={p.y} r={hot ? 7 : 5.5} fill={fill} stroke={hot ? "#5eead4" : "#78716c"} stroke-width={hot ? 2.5 : 1.5} />
              <text
                x={labelX}
                y={p.y + 4}
                text-anchor={pad.side === "left" ? "end" : "start"}
                fill={hot ? "#0f766e" : "#475569"}
                font-size="11"
                font-family="ui-monospace, monospace"
                font-weight="600"
              >
                {pad.silk}
                {pad.gpio != null ? `  ${pad.gpio}` : ""}
              </text>
            </g>
          );
        })}

        {/* Câbles */}
        {wires.map((wire) => {
          const pad = s.pads.find((item) => item.id === wire.padId);
          const pc = placedComponents.find(c => c.component.id === wire.componentId);
          const pin = pc?.shape.pins.find(p => p.id === wire.componentPinId);
          
          if (!pad || !pc || !pin) return null;
          
          const from = padPoint(board, pad);
          const to = { 
            x: pc.x + pin.x * componentScale, 
            y: pc.y + pin.y * componentScale 
          };
          
          const isDataWire = wire.animated || ["data", "sda", "scl", "tx", "rx"].includes(wire.role);
          const isHighlighted = hoveredWire?.key === wire.key;
          
          return (
            <g key={wire.key}>
              <path 
                d={wire.path} 
                fill="none" 
                stroke={wire.color} 
                stroke-width={isHighlighted ? "10" : "6"} 
                stroke-opacity="0.15" 
              />
              <path 
                d={wire.path} 
                fill="none" 
                stroke={wire.color} 
                stroke-width={isHighlighted ? "3.5" : "2.5"} 
                stroke-linecap="round"
                stroke-dasharray={isDataWire ? "8 4" : undefined}
                stroke-dashoffset={isDataWire ? -animOffset : undefined}
              />
              <circle cx={from.x} cy={from.y} r="4" fill={wire.color} opacity="0.6" />
              <circle cx={to.x} cy={to.y} r="4" fill={wire.color} opacity="0.6" />
            </g>
          );
        })}

        {/* Périphériques */}
        {placedComponents.map((pc) => {
          const scaledPins = pc.shape.pins.map(pin => ({
            ...pin,
            x: pin.x * componentScale,
            y: pin.y * componentScale,
          }));
          
          return (
            <g key={pc.component.id} transform={`translate(${pc.x}, ${pc.y}) scale(${componentScale})`}>
              <g dangerouslySetInnerHTML={{ __html: pc.shape.render(0, 0, 1) }} />
              
              {/* Labels pins agrandis */}
              {pc.shape.pins.map(pin => {
                const connectedWire = wires.find(w => 
                  w.componentId === pc.component.id && w.componentPinId === pin.id
                );
                const hot = connectedWire != null || (hover?.pin?.id === pin.id && hover?.component?.id === pc.component.id);
                
                return (
                  <g
                    key={pin.id}
                    onMouseEnter={() => setHover({ 
                      type: "pin", 
                      component: pc.component, 
                      pin, 
                      x: pc.x + pin.x * componentScale, 
                      y: pc.y + pin.y * componentScale 
                    })}
                    onMouseLeave={() => setHover((cur) => {
                      if (cur?.type === "pin" && cur.pin?.id === pin.id) return null;
                      return cur;
                    })}
                  >
                    <circle cx={pin.x} cy={pin.y} r="5" fill="transparent" />
                    {hot && (
                      <circle cx={pin.x} cy={pin.y} r="3" fill={WIRE_COLORS[pin.role]} opacity="0.6" />
                    )}
                    <text
                      x={pin.x}
                      y={pin.y + 8}
                      text-anchor="middle"
                      fill={hot ? "#0f766e" : "#64748b"}
                      font-size="6"
                      font-family="ui-monospace, monospace"
                      font-weight={hot ? "700" : "600"}
                    >
                      {pin.label}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        })}

        {/* Tooltip hover */}
        {hover && facts.length > 0 ? (
          <g pointer-events="none">
            <rect x={hover.x + 14} y={hover.y - 32} width="180" height={20 + facts.length * 16} rx="8" fill="#0f172a" opacity="0.96" />
            {facts.map((line, index) => (
              <text key={line} x={hover.x + 24} y={hover.y - 12 + index * 16} fill="#f8fafc" font-size="11" font-family="ui-monospace, monospace">
                {line}
              </text>
            ))}
          </g>
        ) : null}
      </svg>
      
      <p class="board-stage__hint">
        Survoler une broche pour infos. Routage Manhattan avec rayons.
      </p>
    </div>
  );
}

export function wiresFromComponentsV3(
  board: BoardRef,
  components: EspComponent[],
  resolvePad: (wire: EspComponent["wires"][number]) => BoardPad | undefined,
): LiveWire[] {
  const wires: LiveWire[] = [];
  const s = scene(board);
  const componentScale = 4.0;
  
  const placedComponents = placeComponents(board, components, s.pads);
  
  for (const pc of placedComponents) {
    pc.component.wires.forEach((wire, index) => {
      const pad = resolvePad(wire);
      if (!pad) return;
      
      const pin = pc.shape.pins[index];
      if (!pin) return;
      
      const from = padPoint(board, pad);
      const to = { 
        x: pc.x + pin.x * componentScale, 
        y: pc.y + pin.y * componentScale 
      };
      
      const path = manhattanPath(from, to, pc.side);
      
      wires.push({
        key: `${pc.component.id}-${wire.role}-${index}`,
        role: wire.role,
        color: WIRE_COLORS[wire.role],
        label: `${pc.component.name} · ${wire.label}`,
        componentId: pc.component.id,
        componentName: pc.component.name,
        componentPinId: pin.id,
        padId: pad.id,
        path,
        animated: ["data", "sda", "scl", "tx", "rx"].includes(wire.role),
      });
    });
  }
  
  return wires;
}

export function useLiveWiresV3(initial: LiveWire[]) {
  const [wires, setWires] = useState(initial);
  const signature = initial.map((wire) => wire.key + wire.padId + wire.componentPinId).join("|");
  useEffect(() => {
    setWires(initial);
  }, [signature]);
  return [wires, setWires] as const;
}

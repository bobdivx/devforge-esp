/**
 * Formes SVG réalistes des périphériques pour schémas de câblage.
 * Chaque composant a sa silhouette reconnaissable + broches étiquetées.
 */

import type { EspComponent, WireRole } from "./esp-components";

export interface ComponentPin {
  id: string;
  role: WireRole;
  label: string;
  x: number;
  y: number;
}

export interface ComponentShape {
  width: number;
  height: number;
  pins: ComponentPin[];
  render: (x: number, y: number, scale?: number) => string;
}

/** DS18B20 TO-92 (boîtier plastique 3 pattes) avec résistance pull-up */
function ds18b20Shape(): ComponentShape {
  return {
    width: 60,
    height: 70,
    pins: [
      { id: "gnd", role: "gnd", label: "GND", x: 10, y: 65 },
      { id: "data", role: "data", label: "DQ", x: 30, y: 65 },
      { id: "vcc", role: "vcc", label: "VDD", x: 50, y: 65 },
    ],
    render: (x, y, scale = 1) => `
      <g transform="translate(${x}, ${y}) scale(${scale})">
        <!-- Corps TO-92 agrandi -->
        <path d="M 12 14 L 12 32 Q 12 46 30 46 Q 48 46 48 32 L 48 14 Q 48 10 30 10 Q 12 10 12 14 Z" 
              fill="#1a1a1a" stroke="#333" stroke-width="0.8"/>
        <text x="30" y="28" text-anchor="middle" fill="#ddd" font-size="9" font-weight="600" font-family="monospace">DS18B20</text>
        
        <!-- Pattes -->
        <line x1="10" y1="46" x2="10" y2="65" stroke="#c0c0c0" stroke-width="2"/>
        <line x1="30" y1="46" x2="30" y2="65" stroke="#c0c0c0" stroke-width="2"/>
        <line x1="50" y1="46" x2="50" y2="65" stroke="#c0c0c0" stroke-width="2"/>
        
        <!-- Résistance pull-up 4.7kΩ entre VDD et DQ (plus visible) -->
        <rect x="32" y="52" width="16" height="8" rx="2" fill="#d4a574" stroke="#8b4513" stroke-width="0.8"/>
        <line x1="34" y1="54" x2="36" y2="58" stroke="#8b4513" stroke-width="0.6"/>
        <line x1="38" y1="54" x2="40" y2="58" stroke="#8b4513" stroke-width="0.6"/>
        <line x1="42" y1="54" x2="44" y2="58" stroke="#8b4513" stroke-width="0.6"/>
        <text x="40" y="48" text-anchor="middle" fill="#78716c" font-size="7" font-weight="700" font-family="sans-serif">4.7kΩ</text>
        <line x1="30" y1="56" x2="32" y2="56" stroke="#d4a574" stroke-width="1.5"/>
        <line x1="48" y1="56" x2="50" y2="56" stroke="#d4a574" stroke-width="1.5"/>
        
        <!-- Points de connexion -->
        <circle cx="10" cy="65" r="3" fill="#1e293b" stroke="#94a3b8" stroke-width="1"/>
        <circle cx="30" cy="65" r="3" fill="#1e293b" stroke="#94a3b8" stroke-width="1"/>
        <circle cx="50" cy="65" r="3" fill="#1e293b" stroke="#94a3b8" stroke-width="1"/>
      </g>
    `,
  };
}

/** DHT22 (boîtier blanc avec grille) */
function dht22Shape(): ComponentShape {
  return {
    width: 28,
    height: 52,
    pins: [
      { id: "vcc", role: "vcc", label: "VCC", x: 7, y: 50 },
      { id: "data", role: "data", label: "DATA", x: 14, y: 50 },
      { id: "gnd", role: "gnd", label: "GND", x: 21, y: 50 },
    ],
    render: (x, y, scale = 1) => `
      <g transform="translate(${x}, ${y}) scale(${scale})">
        <!-- Corps blanc -->
        <rect x="2" y="2" width="24" height="40" rx="2" fill="#f8f8f8" stroke="#ccc" stroke-width="0.5"/>
        <text x="14" y="16" text-anchor="middle" fill="#333" font-size="6" font-weight="600" font-family="sans-serif">DHT22</text>
        
        <!-- Grille ventilation -->
        ${[10, 14, 18, 22, 26, 30, 34].map(yy => `<line x1="6" y1="${yy}" x2="22" y2="${yy}" stroke="#ddd" stroke-width="0.5"/>`).join('')}
        
        <!-- Pattes -->
        <line x1="7" y1="42" x2="7" y2="50" stroke="#c0c0c0" stroke-width="1.2"/>
        <line x1="14" y1="42" x2="14" y2="50" stroke="#c0c0c0" stroke-width="1.2"/>
        <line x1="21" y1="42" x2="21" y2="50" stroke="#c0c0c0" stroke-width="1.2"/>
        
        <circle cx="7" cy="50" r="2" fill="#1e293b" stroke="#94a3b8"/>
        <circle cx="14" cy="50" r="2" fill="#1e293b" stroke="#94a3b8"/>
        <circle cx="21" cy="50" r="2" fill="#1e293b" stroke="#94a3b8"/>
      </g>
    `,
  };
}

/** BME280 (module breakout PCB violet/bleu) */
function bme280Shape(): ComponentShape {
  return {
    width: 56,
    height: 50,
    pins: [
      { id: "vcc", role: "vcc", label: "VCC", x: 11, y: 47 },
      { id: "gnd", role: "gnd", label: "GND", x: 23, y: 47 },
      { id: "scl", role: "scl", label: "SCL", x: 35, y: 47 },
      { id: "sda", role: "sda", label: "SDA", x: 47, y: 47 },
    ],
    render: (x, y, scale = 1) => `
      <g transform="translate(${x}, ${y}) scale(${scale})">
        <!-- PCB -->
        <rect x="2" y="2" width="52" height="40" rx="2" fill="#5b21b6" stroke="#4c1d95" stroke-width="0.8"/>
        
        <!-- Puce BME280 -->
        <rect x="16" y="10" width="24" height="18" fill="#1a1a1a" stroke="#333" stroke-width="0.5"/>
        <text x="28" y="22" text-anchor="middle" fill="#ddd" font-size="7" font-weight="600" font-family="monospace">BME280</text>
        
        <!-- Trous de montage -->
        <circle cx="7" cy="7" r="2" fill="none" stroke="#7c3aed" stroke-width="1"/>
        <circle cx="49" cy="7" r="2" fill="none" stroke="#7c3aed" stroke-width="1"/>
        
        <!-- Pins header -->
        <rect x="8" y="42" width="6" height="5" fill="#e0e0e0" stroke="#999"/>
        <rect x="20" y="42" width="6" height="5" fill="#e0e0e0" stroke="#999"/>
        <rect x="32" y="42" width="6" height="5" fill="#e0e0e0" stroke="#999"/>
        <rect x="44" y="42" width="6" height="5" fill="#e0e0e0" stroke="#999"/>
        
        <circle cx="11" cy="47" r="2.5" fill="#1e293b" stroke="#94a3b8"/>
        <circle cx="23" cy="47" r="2.5" fill="#1e293b" stroke="#94a3b8"/>
        <circle cx="35" cy="47" r="2.5" fill="#1e293b" stroke="#94a3b8"/>
        <circle cx="47" cy="47" r="2.5" fill="#1e293b" stroke="#94a3b8"/>
      </g>
    `,
  };
}

/** Module relais (PCB bleu avec relais) */
function relayShape(): ComponentShape {
  return {
    width: 48,
    height: 44,
    pins: [
      { id: "vcc", role: "vcc", label: "VCC", x: 8, y: 42 },
      { id: "gnd", role: "gnd", label: "GND", x: 20, y: 42 },
      { id: "signal", role: "signal", label: "IN", x: 32, y: 42 },
    ],
    render: (x, y, scale = 1) => `
      <g transform="translate(${x}, ${y}) scale(${scale})">
        <!-- PCB bleu -->
        <rect x="2" y="2" width="44" height="36" rx="1.5" fill="#1e40af" stroke="#1e3a8a" stroke-width="0.5"/>
        
        <!-- Relais (boîtier transparent) -->
        <rect x="10" y="8" width="28" height="22" rx="1" fill="#e0f2fe" stroke="#0284c7" stroke-width="0.5" opacity="0.8"/>
        <text x="24" y="21" text-anchor="middle" fill="#1e3a8a" font-size="5" font-weight="600">RELAY</text>
        
        <!-- LED -->
        <circle cx="40" cy="8" r="2" fill="#ef4444"/>
        
        <!-- Pins -->
        <rect x="6" y="38" width="4" height="4" fill="#e0e0e0" stroke="#999"/>
        <rect x="18" y="38" width="4" height="4" fill="#e0e0e0" stroke="#999"/>
        <rect x="30" y="38" width="4" height="4" fill="#e0e0e0" stroke="#999"/>
        
        <circle cx="8" cy="42" r="2" fill="#1e293b" stroke="#94a3b8"/>
        <circle cx="20" cy="42" r="2" fill="#1e293b" stroke="#94a3b8"/>
        <circle cx="32" cy="42" r="2" fill="#1e293b" stroke="#94a3b8"/>
      </g>
    `,
  };
}

/** LD2451 radar (PCB avec antenne) */
function ld2451Shape(): ComponentShape {
  return {
    width: 70,
    height: 76,
    pins: [
      { id: "vcc", role: "vcc", label: "5V", x: 14, y: 72 },
      { id: "gnd", role: "gnd", label: "GND", x: 28, y: 72 },
      { id: "tx", role: "tx", label: "TX", x: 42, y: 72 },
      { id: "rx", role: "rx", label: "RX", x: 56, y: 72 },
    ],
    render: (x, y, scale = 1) => `
      <g transform="translate(${x}, ${y}) scale(${scale})">
        <!-- PCB vert -->
        <rect x="2" y="2" width="66" height="66" rx="3" fill="#059669" stroke="#047857" stroke-width="0.8"/>
        
        <!-- Zone antenne (grille) -->
        <rect x="10" y="10" width="50" height="34" rx="2" fill="#10b981" stroke="#059669" stroke-width="0.5"/>
        ${[0, 1, 2, 3, 4, 5, 6].map(i => `<line x1="12" y1="${14 + i * 5}" x2="58" y2="${14 + i * 5}" stroke="#047857" stroke-width="0.5" opacity="0.5"/>`).join('')}
        
        <!-- Puce HLK -->
        <rect x="22" y="48" width="26" height="14" fill="#1a1a1a" stroke="#333" stroke-width="0.5"/>
        <text x="35" y="57" text-anchor="middle" fill="#ddd" font-size="6" font-weight="600" font-family="monospace">LD2451</text>
        
        <!-- Pins -->
        <rect x="11" y="68" width="6" height="4" fill="#e0e0e0" stroke="#999"/>
        <rect x="25" y="68" width="6" height="4" fill="#e0e0e0" stroke="#999"/>
        <rect x="39" y="68" width="6" height="4" fill="#e0e0e0" stroke="#999"/>
        <rect x="53" y="68" width="6" height="4" fill="#e0e0e0" stroke="#999"/>
        
        <circle cx="14" cy="72" r="2.5" fill="#1e293b" stroke="#94a3b8"/>
        <circle cx="28" cy="72" r="2.5" fill="#1e293b" stroke="#94a3b8"/>
        <circle cx="42" cy="72" r="2.5" fill="#1e293b" stroke="#94a3b8"/>
        <circle cx="56" cy="72" r="2.5" fill="#1e293b" stroke="#94a3b8"/>
      </g>
    `,
  };
}

/** OLED 0.96" (écran + PCB) */
function oledShape(): ComponentShape {
  return {
    width: 44,
    height: 48,
    pins: [
      { id: "gnd", role: "gnd", label: "GND", x: 10, y: 46 },
      { id: "vcc", role: "vcc", label: "VCC", x: 18, y: 46 },
      { id: "scl", role: "scl", label: "SCL", x: 26, y: 46 },
      { id: "sda", role: "sda", label: "SDA", x: 34, y: 46 },
    ],
    render: (x, y, scale = 1) => `
      <g transform="translate(${x}, ${y}) scale(${scale})">
        <!-- PCB -->
        <rect x="2" y="2" width="40" height="40" rx="2" fill="#1e3a8a" stroke="#1e40af" stroke-width="0.5"/>
        
        <!-- Écran OLED -->
        <rect x="6" y="6" width="32" height="28" rx="1" fill="#0a0a0a" stroke="#333" stroke-width="0.3"/>
        <rect x="8" y="8" width="28" height="24" fill="#1e40af" opacity="0.3"/>
        <text x="22" y="22" text-anchor="middle" fill="#60a5fa" font-size="6" font-family="monospace">OLED</text>
        
        <!-- Pins -->
        <rect x="8" y="42" width="4" height="4" fill="#e0e0e0" stroke="#999"/>
        <rect x="16" y="42" width="4" height="4" fill="#e0e0e0" stroke="#999"/>
        <rect x="24" y="42" width="4" height="4" fill="#e0e0e0" stroke="#999"/>
        <rect x="32" y="42" width="4" height="4" fill="#e0e0e0" stroke="#999"/>
        
        <circle cx="10" cy="46" r="2" fill="#1e293b" stroke="#94a3b8"/>
        <circle cx="18" cy="46" r="2" fill="#1e293b" stroke="#94a3b8"/>
        <circle cx="26" cy="46" r="2" fill="#1e293b" stroke="#94a3b8"/>
        <circle cx="34" cy="46" r="2" fill="#1e293b" stroke="#94a3b8"/>
      </g>
    `,
  };
}

/** LED simple avec résistance */
function ledShape(): ComponentShape {
  return {
    width: 32,
    height: 48,
    pins: [
      { id: "signal", role: "signal", label: "+", x: 10, y: 46 },
      { id: "gnd", role: "gnd", label: "-", x: 22, y: 46 },
    ],
    render: (x, y, scale = 1) => `
      <g transform="translate(${x}, ${y}) scale(${scale})">
        <!-- Résistance -->
        <rect x="8" y="8" width="16" height="6" rx="1" fill="#d4a574" stroke="#a67c52" stroke-width="0.5"/>
        <line x1="10" y1="10" x2="12" y2="12" stroke="#8b4513" stroke-width="0.3"/>
        <line x1="14" y1="10" x2="16" y2="12" stroke="#8b4513" stroke-width="0.3"/>
        <line x1="18" y1="10" x2="20" y2="12" stroke="#8b4513" stroke-width="0.3"/>
        <text x="16" y="20" text-anchor="middle" fill="#666" font-size="5" font-family="monospace">220Ω</text>
        
        <!-- LED -->
        <circle cx="16" cy="30" r="6" fill="#ef4444" stroke="#dc2626" stroke-width="0.5" opacity="0.8"/>
        <path d="M 16 24 L 16 36" stroke="#fff" stroke-width="1" opacity="0.5"/>
        
        <!-- Pattes -->
        <line x1="10" y1="36" x2="10" y2="46" stroke="#c0c0c0" stroke-width="1.2"/>
        <line x1="22" y1="36" x2="22" y2="46" stroke="#c0c0c0" stroke-width="1.2"/>
        
        <circle cx="10" cy="46" r="2" fill="#1e293b" stroke="#94a3b8"/>
        <circle cx="22" cy="46" r="2" fill="#1e293b" stroke="#94a3b8"/>
      </g>
    `,
  };
}

/** Mapping ID composant → forme */
export function getComponentShape(component: EspComponent): ComponentShape | null {
  const shapeMap: Record<string, () => ComponentShape> = {
    ds18b20: ds18b20Shape,
    onewire_bus: ds18b20Shape, // Même forme que DS18B20
    dht22: dht22Shape,
    bme280: bme280Shape,
    aht20: bme280Shape, // Même forme (I2C 4 pins)
    sht3x: bme280Shape,
    relay: relayShape,
    hlk_ld2451: ld2451Shape,
    hlk_ld2450: ld2451Shape,
    hlk_ld2412: ld2451Shape,
    ssd1306: oledShape,
    led: ledShape,
  };

  const factory = shapeMap[component.id];
  return factory ? factory() : null;
}

/** Forme générique (rectangle avec pins) pour composants sans forme spécifique */
export function genericComponentShape(component: EspComponent): ComponentShape {
  const pinCount = component.wires.length;
  const width = Math.max(40, pinCount * 10);
  const height = 40;
  const pinSpacing = width / (pinCount + 1);

  return {
    width,
    height,
    pins: component.wires.map((wire, i) => ({
      id: wire.role,
      role: wire.role,
      label: wire.label.split('→')[0].trim(),
      x: pinSpacing * (i + 1),
      y: height - 2,
    })),
    render: (x, y, scale = 1) => `
      <g transform="translate(${x}, ${y}) scale(${scale})">
        <rect x="2" y="2" width="${width - 4}" height="${height - 8}" rx="2" 
              fill="#e2e8f0" stroke="#94a3b8" stroke-width="0.5"/>
        <text x="${width / 2}" y="${height / 2 + 2}" text-anchor="middle" 
              fill="#334155" font-size="7" font-family="sans-serif" font-weight="600">
          ${component.name}
        </text>
        ${component.wires.map((wire, i) => `
          <circle cx="${pinSpacing * (i + 1)}" cy="${height - 2}" r="2" 
                  fill="#1e293b" stroke="#94a3b8"/>
        `).join('')}
      </g>
    `,
  };
}

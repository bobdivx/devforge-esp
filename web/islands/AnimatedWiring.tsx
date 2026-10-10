/** @jsxImportSource preact */
import { useEffect, useRef, useState } from "preact/hooks";
import type { BoardKind } from "../lib/esp-wiring";
import { componentById, type EspComponent } from "../lib/esp-components";

interface AnimatedWiringProps {
  board: BoardKind;
  componentIds: string[];
}

interface Connection {
  from: { x: number; y: number };
  to: { x: number; y: number };
  color: string;
  label: string;
  animated: boolean;
}

/**
 * Schéma de câblage animé avec flux de données
 */
export function AnimatedWiring({ board, componentIds }: AnimatedWiringProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [components, setComponents] = useState<EspComponent[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const animationFrame = useRef<number>(0);

  // Charger les composants
  useEffect(() => {
    const loaded = componentIds
      .map((id) => componentById(id))
      .filter(Boolean) as EspComponent[];
    setComponents(loaded);
  }, [componentIds]);

  // Générer les connexions
  useEffect(() => {
    const newConnections: Connection[]= [];
    
    // ESP au centre
    const espX = 200;
    const espY = 200;
    
    components.forEach((comp, index) => {
      // Position du composant en cercle autour de l'ESP
      const angle = (index / components.length) * Math.PI * 2 - Math.PI / 2;
      const radius = 120;
      const compX = espX + Math.cos(angle) * radius;
      const compY = espY + Math.sin(angle) * radius;
      
      // Connexions selon les fils
      comp.wires.forEach((wire) => {
        let color = "#94a3b8";
        let label = wire.label;
        
        if (wire.role === "vcc") {
          color = "#ef4444";
          label = "3V3";
        } else if (wire.role === "gnd") {
          color = "#475569";
          label = "GND";
        } else if (wire.role === "data" || wire.role === "sda" || wire.role === "scl") {
          color = "#0d6e63";
        }
        
        newConnections.push({
          from: { x: espX, y: espY },
          to: { x: compX, y: compY },
          color,
          label,
          animated: wire.role === "data" || wire.role === "sda",
        });
      });
    });
    
    setConnections(newConnections);
  }, [components]);

  // Animation canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    
    let offset = 0;
    
    function animate() {
      if (!ctx || !canvas) return;
      
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      offset = (offset + 1) % 20;
      
      // Dessiner les connexions
      connections.forEach((conn) => {
        ctx.beginPath();
        ctx.moveTo(conn.from.x, conn.from.y);
        ctx.lineTo(conn.to.x, conn.to.y);
        
        if (conn.animated) {
          ctx.setLineDash([8, 4]);
          ctx.lineDashOffset = -offset;
          ctx.strokeStyle = conn.color;
          ctx.lineWidth = 3;
        } else {
          ctx.setLineDash([]);
          ctx.strokeStyle = conn.color;
          ctx.lineWidth = 2;
        }
        
        ctx.stroke();
        
        // Label au milieu
        const midX = (conn.from.x + conn.to.x) / 2;
        const midY = (conn.from.y + conn.to.y) / 2;
        ctx.fillStyle = "#0f172a";
        ctx.font = "10px sans-serif";
        ctx.fillText(conn.label, midX + 5, midY - 5);
      });
      
      // Dessiner l'ESP au centre
      ctx.fillStyle = "#0d6e63";
      ctx.fillRect(180, 180, 40, 40);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 12px sans-serif";
      ctx.fillText(board, 188, 204);
      
      // Dessiner les composants
      components.forEach((comp, index) => {
        const angle = (index / components.length) * Math.PI * 2 - Math.PI / 2;
        const radius = 120;
        const compX = 200 + Math.cos(angle) * radius;
        const compY = 200 + Math.sin(angle) * radius;
        
        ctx.fillStyle = "#e2e8f0";
        ctx.fillRect(compX - 25, compY - 15, 50, 30);
        ctx.strokeStyle = "#cbd5e1";
        ctx.lineWidth = 1;
        ctx.strokeRect(compX - 25, compY - 15, 50, 30);
        
        ctx.fillStyle = "#0f172a";
        ctx.font = "9px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(comp.name, compX, compY + 2);
      });
      
      animationFrame.current = requestAnimationFrame(animate);
    }
    
    animate();
    
    return () => {
      if (animationFrame.current) {
        cancelAnimationFrame(animationFrame.current);
      }
    };
  }, [board, components, connections]);

  if (components.length === 0) {
    return (
      <div class="flex h-96 items-center justify-center rounded-2xl border border-base-300/70 bg-base-100">
        <p class="text-sm text-base-content/55">Ajoutez des composants pour voir le schéma</p>
      </div>
    );
  }

  return (
    <div class="surface relative overflow-hidden p-4">
      <div class="mb-3 flex items-center justify-between">
        <h3 class="font-display text-lg font-bold">Schéma de câblage</h3>
        <span class="badge badge-primary badge-sm">Animé</span>
      </div>
      
      <div class="rounded-2xl border border-base-300/70 bg-gradient-to-br from-base-100 to-base-200/50 p-4">
        <canvas
          ref={canvasRef}
          width={400}
          height={400}
          class="mx-auto"
        />
      </div>
      
      <div class="mt-4 grid gap-2 text-xs sm:grid-cols-3">
        <div class="flex items-center gap-2">
          <div class="h-2 w-8 rounded bg-[#ef4444]" />
          <span class="text-base-content/70">3V3</span>
        </div>
        <div class="flex items-center gap-2">
          <div class="h-2 w-8 rounded bg-[#475569]" />
          <span class="text-base-content/70">GND</span>
        </div>
        <div class="flex items-center gap-2">
          <div class="h-2 w-8 rounded bg-[#0d6e63]" style="animation: pulse 2s infinite" />
          <span class="text-base-content/70">Données</span>
        </div>
      </div>
      
      <div class="mt-4 rounded-xl border border-info/30 bg-info/10 p-3 text-xs text-base-content/70">
        <strong class="text-info">💡 Conseil :</strong> Les connexions animées indiquent le flux de données en temps réel.
        Vérifiez bien que chaque fil correspond à la couleur physique de vos modules.
      </div>
    </div>
  );
}

/**
 * Schéma statique simple (fallback)
 */
export function SimpleWiringDiagram({ board, componentIds }: AnimatedWiringProps) {
  const components = componentIds
    .map((id) => componentById(id))
    .filter(Boolean) as EspComponent[];

  if (components.length === 0) {
    return null;
  }

  return (
    <div class="surface p-4">
      <h3 class="mb-3 font-display text-lg font-bold">Connexions</h3>
      <div class="space-y-3">
        {components.map((comp) => (
          <div key={comp.id} class="rounded-xl border border-base-300/70 bg-base-100 p-3">
            <p class="mb-2 font-semibold">{comp.name}</p>
            <ul class="space-y-1 text-sm text-base-content/70">
              {comp.wires.map((wire, index) => (
                <li key={index} class="flex items-center gap-2">
                  <span
                    class={`inline-block h-2 w-2 rounded-full ${
                      wire.role === "vcc"
                        ? "bg-error"
                        : wire.role === "gnd"
                          ? "bg-base-content/40"
                          : "bg-primary"
                    }`}
                  />
                  <code class="text-xs">{wire.label}</code>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

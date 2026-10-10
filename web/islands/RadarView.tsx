/** @jsxImportSource preact */
import { useEffect, useState, useRef } from "preact/hooks";
import { Activity, Radar as RadarIcon, RefreshCw } from "lucide-preact";

interface RadarTarget {
  index: number;
  x: number;
  y: number;
  distance: number;
  angle: number;
  speed: number;
  resolution: number;
}

interface RadarData {
  enabled: boolean;
  connected: boolean;
  target_count: number;
  last_update: number;
  targets: RadarTarget[];
}

interface Props {
  localUrl: string;
}

export function RadarView({ localUrl }: Props) {
  const [data, setData] = useState<RadarData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Polling des données radar
  useEffect(() => {
    const fetchRadar = async () => {
      try {
        const response = await fetch("/api/esp-relay", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            espUrl: localUrl,
            path: "/api/radar",
          }),
        });

        const result = await response.json();
        if (result.ok && result.data) {
          const radarData = JSON.parse(result.data);
          setData(radarData);
          setError(null);
        } else {
          setError(result.error || "Erreur de récupération");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Erreur réseau");
      } finally {
        setLoading(false);
      }
    };

    fetchRadar();
    const timer = setInterval(fetchRadar, 500); // 2 FPS
    return () => clearInterval(timer);
  }, [localUrl]);

  // Dessiner le radar sur le canvas
  useEffect(() => {
    if (!data || !canvasRef.current) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    const centerX = width / 2;
    const centerY = height;
    const scale = 0.5; // 1 cm = 0.5 px

    // Effacer
    ctx.clearRect(0, 0, width, height);

    // Grille de portée (cercles concentriques)
    ctx.strokeStyle = "#e5e7eb";
    ctx.lineWidth = 1;
    for (let r = 100; r <= 600; r += 100) {
      ctx.beginPath();
      ctx.arc(centerX, centerY, r * scale, 0, Math.PI * 2);
      ctx.stroke();
      
      // Étiquette distance
      ctx.fillStyle = "#9ca3af";
      ctx.font = "10px monospace";
      ctx.fillText(`${r}cm`, centerX + r * scale + 5, centerY - 5);
    }

    // Ligne centrale (0°)
    ctx.strokeStyle = "#d1d5db";
    ctx.beginPath();
    ctx.moveTo(centerX, centerY);
    ctx.lineTo(centerX, centerY - 300);
    ctx.stroke();

    // Dessiner les cibles
    if (data.targets && data.targets.length > 0) {
      data.targets.forEach((target, i) => {
        const px = centerX + target.x * scale;
        const py = centerY - target.y * scale;

        // Couleur selon l'index
        const colors = ["#ef4444", "#3b82f6", "#10b981"];
        const color = colors[i % colors.length];

        // Cercle de la cible
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(px, py, 8, 0, Math.PI * 2);
        ctx.fill();

        // Halo pulsant
        ctx.strokeStyle = color + "40";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, py, 15, 0, Math.PI * 2);
        ctx.stroke();

        // Label
        ctx.fillStyle = "#1f2937";
        ctx.font = "bold 11px sans-serif";
        ctx.fillText(`#${target.index + 1}`, px + 12, py + 4);

        // Vecteur de vitesse
        if (Math.abs(target.speed) > 1) {
          const angle = (target.angle * Math.PI) / 180;
          const vx = Math.sin(angle) * target.speed * 2;
          const vy = -Math.cos(angle) * target.speed * 2;
          
          ctx.strokeStyle = color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px + vx, py + vy);
          ctx.stroke();
          
          // Flèche
          const arrowSize = 5;
          const arrowAngle = Math.atan2(vy, vx);
          ctx.beginPath();
          ctx.moveTo(px + vx, py + vy);
          ctx.lineTo(
            px + vx - arrowSize * Math.cos(arrowAngle - Math.PI / 6),
            py + vy - arrowSize * Math.sin(arrowAngle - Math.PI / 6),
          );
          ctx.moveTo(px + vx, py + vy);
          ctx.lineTo(
            px + vx - arrowSize * Math.cos(arrowAngle + Math.PI / 6),
            py + vy - arrowSize * Math.sin(arrowAngle + Math.PI / 6),
          );
          ctx.stroke();
        }
      });
    }

    // Zone de détection (arc 120°)
    ctx.strokeStyle = "#3b82f6" + "20";
    ctx.fillStyle = "#3b82f6" + "10";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(centerX, centerY);
    ctx.arc(centerX, centerY, 300, -Math.PI * 0.67, -Math.PI * 0.33);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }, [data]);

  if (loading) {
    return (
      <div class="flex items-center justify-center p-12">
        <RefreshCw class="w-8 h-8 text-indigo-600 animate-spin" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div class="bg-red-50 border-2 border-red-300 rounded-xl p-6">
        <p class="text-red-900 font-bold">Erreur radar</p>
        <p class="text-red-700 text-sm mt-2">{error || "Données non disponibles"}</p>
      </div>
    );
  }

  if (!data.enabled) {
    return (
      <div class="bg-yellow-50 border-2 border-yellow-300 rounded-xl p-6">
        <p class="text-yellow-900 font-bold">Radar désactivé</p>
        <p class="text-yellow-700 text-sm mt-2">
          Le radar LD2451 n'est pas activé sur ce firmware.
        </p>
      </div>
    );
  }

  if (!data.connected) {
    return (
      <div class="bg-orange-50 border-2 border-orange-300 rounded-xl p-6">
        <p class="text-orange-900 font-bold">Radar non connecté</p>
        <p class="text-orange-700 text-sm mt-2">
          Le radar LD2451 ne répond pas. Vérifiez le câblage UART (GPIO16/17).
        </p>
      </div>
    );
  }

  return (
    <div class="space-y-6">
      {/* En-tête */}
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-3">
          <RadarIcon class="w-6 h-6 text-indigo-600" />
          <div>
            <h3 class="text-lg font-bold text-gray-900">Radar LD2451</h3>
            <p class="text-sm text-gray-600">
              {data.target_count} {data.target_count === 1 ? "cible détectée" : "cibles détectées"}
            </p>
          </div>
        </div>
        <div class="flex items-center gap-2 text-green-600">
          <Activity class="w-5 h-5 animate-pulse" />
          <span class="text-sm font-medium">Actif</span>
        </div>
      </div>

      {/* Canvas de visualisation */}
      <div class="bg-white rounded-xl shadow-lg p-6">
        <canvas
          ref={canvasRef}
          width={600}
          height={400}
          class="w-full border-2 border-gray-200 rounded-lg"
        />
        <p class="text-xs text-gray-500 text-center mt-2">
          Vue du dessus • Origine = radar • Cercles = portée en cm
        </p>
      </div>

      {/* Tableau des cibles */}
      {data.targets && data.targets.length > 0 && (
        <div class="bg-white rounded-xl shadow-lg overflow-hidden">
          <table class="w-full text-sm">
            <thead class="bg-gray-100">
              <tr>
                <th class="px-4 py-3 text-left font-semibold text-gray-700">#</th>
                <th class="px-4 py-3 text-right font-semibold text-gray-700">X (cm)</th>
                <th class="px-4 py-3 text-right font-semibold text-gray-700">Y (cm)</th>
                <th class="px-4 py-3 text-right font-semibold text-gray-700">Distance</th>
                <th class="px-4 py-3 text-right font-semibold text-gray-700">Angle</th>
                <th class="px-4 py-3 text-right font-semibold text-gray-700">Vitesse</th>
              </tr>
            </thead>
            <tbody>
              {data.targets.map((target) => (
                <tr key={target.index} class="border-t border-gray-200 hover:bg-gray-50">
                  <td class="px-4 py-3 font-mono font-bold">#{target.index + 1}</td>
                  <td class="px-4 py-3 text-right font-mono">{target.x.toFixed(1)}</td>
                  <td class="px-4 py-3 text-right font-mono">{target.y.toFixed(1)}</td>
                  <td class="px-4 py-3 text-right font-mono">{target.distance} cm</td>
                  <td class="px-4 py-3 text-right font-mono">{target.angle}°</td>
                  <td class="px-4 py-3 text-right font-mono">
                    <span
                      class={`px-2 py-1 rounded ${
                        target.speed > 1
                          ? "bg-green-100 text-green-800"
                          : target.speed < -1
                          ? "bg-red-100 text-red-800"
                          : "bg-gray-100 text-gray-800"
                      }`}
                    >
                      {target.speed > 0 ? "+" : ""}
                      {target.speed.toFixed(1)} cm/s
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** @jsxImportSource preact */
/**
 * Tuile radar réduite pour la fiche rapide de la flotte : s'abonne au flux de l'API native si
 * l'appareil est sous ESPHome, puis affiche RadarScope en mode compact (rien sinon).
 */
import { useEffect, useState } from "preact/hooks";
import { apiJson } from "../lib/spaces";
import { useEsphomeStream } from "./EsphomeNative";
import { RadarScope } from "./RadarScope";

export function RadarLiveTile({ deviceId }: { deviceId: string }) {
  const [esphome, setEsphome] = useState(false);
  useEffect(() => {
    let stopped = false;
    setEsphome(false);
    void apiJson<{ transport?: string }>(`/api/devices/${encodeURIComponent(deviceId)}/desk`)
      .then((d) => !stopped && setEsphome(d.transport === "esphome"))
      .catch(() => undefined);
    return () => {
      stopped = true;
    };
  }, [deviceId]);
  const native = useEsphomeStream(deviceId, esphome);
  if (!esphome) return null;
  return <RadarScope state={native.state} compact href={`/appareils/fiche/?id=${encodeURIComponent(deviceId)}&onglet=live`} />;
}

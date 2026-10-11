/**
 * « Compiler et mettre à jour en OTA » en un geste, pour un appareil ESPHome déjà flashé :
 * compilation serveur (useEsphomeBuild) puis OTA via le serveur (runEsphomeOta).
 * Utilisé par le bandeau de mise à jour des YAML et par l'onglet Dépannage.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { parseEsphomeYaml } from "./esphome-model";
import { runEsphomeOta, useEsphomeBuild } from "./use-esphome-build";

export interface OtaDevice {
  id: string;
  chip: string;
  ip: string;
  wifiId?: string | null;
}

export type OtaPhase = "idle" | "compiling" | "ota" | "done" | "failed";

export function useCompileAndOta(device: OtaDevice) {
  const build = useEsphomeBuild();
  const [phase, setPhase] = useState<OtaPhase>("idle");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [otaProgress, setOtaProgress] = useState(0);
  const waiting = useRef(false);
  const after = useRef<(() => void) | null>(null);

  async function run(yaml: string, onDone?: () => void) {
    setError("");
    setOtaProgress(0);
    after.current = onDone || null;
    if (!device.ip) {
      setPhase("failed");
      setError("Adresse IP de la carte inconnue : ouvrez l'onglet Live pour la détecter, puis réessayez.");
      return;
    }
    setPhase("compiling");
    setMessage("Compilation sur le serveur…");
    waiting.current = true;
    const id = await build.start({
      yamlContent: yaml,
      chip: /8266/.test(device.chip) ? "esp8266" : "esp32",
      deviceId: device.id,
      deviceName: parseEsphomeYaml(yaml).name || undefined,
      wifiId: device.wifiId || null,
    });
    if (!id) waiting.current = false;
  }

  useEffect(() => {
    if (!waiting.current) return;
    if (build.status === "failed") {
      waiting.current = false;
      setPhase("failed");
      setError(build.error || "Compilation échouée.");
      return;
    }
    if (build.status !== "success" || !build.jobId) return;
    waiting.current = false;
    setPhase("ota");
    setMessage(`Envoi OTA vers ${device.ip}…`);
    runEsphomeOta(build.jobId, device.ip, (p, msg) => {
      setOtaProgress(p);
      if (msg) setMessage(msg);
    })
      .then(() => {
        setPhase("done");
        setMessage("Carte mise à jour : elle redémarre (environ 20 s).");
        after.current?.();
      })
      .catch((err) => {
        setPhase("failed");
        setError(err instanceof Error ? err.message : "OTA échoué.");
      });
  }, [build.status, build.jobId]);

  const progress = phase === "compiling" ? Math.round(build.progress * 0.75) : phase === "ota" ? 75 + Math.round(otaProgress * 0.25) : phase === "done" ? 100 : 0;
  return {
    run,
    phase,
    progress,
    message,
    error,
    logs: build.logs,
    busy: phase === "compiling" || phase === "ota",
    reset: () => {
      build.reset();
      setPhase("idle");
      setError("");
    },
  };
}

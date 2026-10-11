import { useState, useEffect, useRef } from "preact/hooks";
import EspFlasher from "./EspFlasher";

interface Device {
  id: string;
  slug: string;
  name: string;
  brand: string;
  chip: string;
  yaml_content: string | null;
}

interface Component {
  id: string;
  slug: string;
  name: string;
  category: string;
  bus: string | null;
  icon: string;
  yaml_example: string | null;
}

interface Props {
  device: Device | null;
  onClose: () => void;
}

export default function EsphomeWizard({ device, onClose }: Props) {
  const [step, setStep] = useState<"config" | "components" | "compile" | "flash">("config");
  const [yamlContent, setYamlContent] = useState("");
  const [deviceName, setDeviceName] = useState("");
  const [compileJobId, setCompileJobId] = useState<string | null>(null);
  const [compileProgress, setCompileProgress] = useState(0);
  const [compileLogs, setCompileLogs] = useState<string[]>([]);
  const [binPath, setBinPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showFlasher, setShowFlasher] = useState(false);
  const [showOtaDialog, setShowOtaDialog] = useState(false);
  const [otaIp, setOtaIp] = useState("");
  const [otaPassword, setOtaPassword] = useState("");
  const [otaProgress, setOtaProgress] = useState(0);
  const [otaMessage, setOtaMessage] = useState("");
  const [otaInProgress, setOtaInProgress] = useState(false);
  const logsEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (device) {
      setDeviceName(device.name.toLowerCase().replace(/[^a-z0-9]+/g, "_"));
      
      // Charger settings admin pour injecter Wi-Fi
      fetch("/api/admin/settings")
        .then(res => res.ok ? res.json() : {})
        .then(settings => {
          const yaml = device.yaml_content || generateBaseYaml(device);
          const wifiInjected = injectWifiSecrets(yaml, settings.ssid || "", settings.password || "");
          setYamlContent(wifiInjected);
        })
        .catch(() => {
          setYamlContent(device.yaml_content || generateBaseYaml(device));
        });
    }
  }, [device]);

  useEffect(() => {
    // Auto-scroll des logs
    if (logsEndRef.current) {
      logsEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [compileLogs]);

  function injectWifiSecrets(yaml: string, ssid: string, password: string): string {
    if (!ssid) return yaml;
    
    // Injecter ssid/password dans section wifi existante
    const wifiRegex = /wifi:\s*\n(\s+)(.+)/;
    const match = yaml.match(wifiRegex);
    
    if (match) {
      const indent = match[1];
      const wifiConfig = `wifi:\n${indent}ssid: "${ssid}"\n${indent}password: "${password}"\n${indent}ap:\n${indent}  ssid: "DevForge Fallback"\n${indent}  password: "devforge123"`;
      return yaml.replace(wifiRegex, wifiConfig);
    }
    
    return yaml;
  }

  function generateBaseYaml(dev: Device): string {
    return `esphome:
  name: ${dev.name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}
  platform: ${dev.chip}
  board: ${dev.chip === "esp8266" ? "nodemcuv2" : "esp32dev"}

# Wi-Fi configuré automatiquement depuis Admin
wifi:
  networks: []
  ap:
    ssid: "DevForge Fallback"
    password: "devforge123"

# Activer les logs
logger:

# Activer l'API Home Assistant (optionnel)
api:
  password: "devforge"

# Activer OTA pour mise à jour sans fil
ota:
  password: "devforge"

# Serveur web pour accès direct
web_server:
  port: 80

# Configuration à compléter
`;
  }

  async function startCompile() {
    setStep("compile");
    setError(null);
    setCompileLogs([]);
    setCompileProgress(0);

    try {
      const response = await fetch("/api/esphome/compile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          yamlContent,
          chip: device?.chip || "esp32",
          deviceName,
        }),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || "Erreur lors du démarrage de la compilation");
      }

      const { jobId } = await response.json();
      setCompileJobId(jobId);

      // Polling du statut
      pollCompileStatus(jobId);
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function pollCompileStatus(jobId: string) {
    const interval = setInterval(async () => {
      try {
        const response = await fetch(`/api/esphome/compile/${jobId}`);
        if (!response.ok) throw new Error("Erreur lors de la récupération du statut");

        const job = await response.json();
        setCompileProgress(job.progress);

        if (job.logs) {
          const lines = job.logs.split("\n").filter((l: string) => l.trim());
          setCompileLogs(lines);
        }

        if (job.status === "completed") {
          clearInterval(interval);
          setBinPath(job.binPath);
          setCompileLogs(prev => [...prev, `✅ Compilation terminée: ${(job.binSize / 1024).toFixed(1)} KB`]);
        } else if (job.status === "failed") {
          clearInterval(interval);
          setError(job.error || "Erreur de compilation");
        }
      } catch (err: any) {
        console.error("Erreur polling:", err);
      }
    }, 2000);
  }

  const validateYaml = () => {
    try {
      // Validation basique
      if (!yamlContent.includes("esphome:")) {
        return "Le bloc 'esphome:' est obligatoire";
      }
      if (!deviceName.match(/^[a-z0-9_]+$/)) {
        return "Le nom de l'appareil doit contenir uniquement des lettres, chiffres et underscores";
      }
      return null;
    } catch (err: any) {
      return err.message;
    }
  };

  async function handleOta() {
    if (!otaIp.trim()) {
      setError("IP de l'ESP requise");
      return;
    }
    
    setOtaInProgress(true);
    setOtaProgress(0);
    setOtaMessage("Connexion...");
    setError(null);
    
    try {
      const response = await fetch("/api/esphome/ota", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceIp: otaIp.trim(),
          jobId: compileJobId,
          otaPassword: otaPassword.trim(),
        }),
      });
      
      if (!response.ok) {
        throw new Error("Erreur OTA");
      }
      
      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        
        const text = decoder.decode(value);
        const lines = text.split("\n").filter(l => l.startsWith("data: "));
        
        for (const line of lines) {
          const json = JSON.parse(line.substring(6));
          setOtaProgress(json.progress || 0);
          setOtaMessage(json.message || "");
          
          if (json.done) {
            setTimeout(() => {
              setShowOtaDialog(false);
              setOtaInProgress(false);
            }, 2000);
          }
          
          if (json.error) {
            setError(json.message);
            setOtaInProgress(false);
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur OTA");
      setOtaInProgress(false);
    }
  }

  const handleNext = () => {
    const validationError = validateYaml();
    if (validationError) {
      setError(validationError);
      return;
    }
    setError(null);
    startCompile();
  };

  if (!device) return null;

  return (
    <div class="modal modal-open">
      <div class="modal-box max-w-6xl h-[90vh] flex flex-col">
        {/* Header */}
        <div class="flex items-center justify-between mb-4">
          <div>
            <h3 class="font-bold text-2xl">🚀 Créer depuis {device.name}</h3>
            <p class="text-sm opacity-70">{device.brand} • {device.chip}</p>
          </div>
          <button class="btn btn-sm btn-circle btn-ghost" onClick={onClose}>✕</button>
        </div>

        {/* Steps */}
        <ul class="steps steps-horizontal w-full mb-6">
          <li class={`step ${step === "config" || step === "components" || step === "compile" || step === "flash" ? "step-primary" : ""}`}>
            Configuration
          </li>
          <li class={`step ${step === "components" || step === "compile" || step === "flash" ? "step-primary" : ""}`}>
            Composants
          </li>
          <li class={`step ${step === "compile" || step === "flash" ? "step-primary" : ""}`}>
            Compilation
          </li>
          <li class={`step ${step === "flash" ? "step-primary" : ""}`}>
            Flash
          </li>
        </ul>

        {/* Content */}
        <div class="flex-1 overflow-y-auto">
          {/* Étape 1: Configuration */}
          {step === "config" && (
            <div class="space-y-4">
              <div class="form-control">
                <label class="label">
                  <span class="label-text font-semibold">Nom de l'appareil</span>
                </label>
                <input
                  type="text"
                  class="input input-bordered"
                  value={deviceName}
                  onInput={(e) => setDeviceName((e.target as HTMLInputElement).value)}
                  placeholder="mon_appareil"
                />
                <label class="label">
                  <span class="label-text-alt">Lettres minuscules, chiffres et underscores uniquement</span>
                </label>
              </div>

              <div class="form-control">
                <label class="label">
                  <span class="label-text font-semibold">Configuration YAML</span>
                  <a href="https://esphome.io/" target="_blank" class="label-text-alt link">
                    📖 Documentation ESPHome
                  </a>
                </label>
                <textarea
                  class="textarea textarea-bordered font-mono text-sm h-96"
                  value={yamlContent}
                  onInput={(e) => setYamlContent((e.target as HTMLTextAreaElement).value)}
                />
              </div>

              {error && (
                <div class="alert alert-error">
                  <span>{error}</span>
                </div>
              )}
            </div>
          )}

          {/* Étape 3: Compilation */}
          {step === "compile" && (
            <div class="space-y-4">
              <div class="card bg-base-200">
                <div class="card-body">
                  <h4 class="font-semibold mb-2">📊 Progression</h4>
                  <progress
                    class="progress progress-primary w-full"
                    value={compileProgress}
                    max="100"
                  ></progress>
                  <p class="text-sm text-center">{compileProgress}%</p>
                </div>
              </div>

              <div class="card bg-base-200">
                <div class="card-body">
                  <h4 class="font-semibold mb-2">📝 Logs de compilation</h4>
                  <div class="bg-black text-green-400 font-mono text-xs p-4 rounded-lg h-96 overflow-y-auto">
                    {compileLogs.map((line, i) => (
                      <div key={i}>{line}</div>
                    ))}
                    <div ref={logsEndRef}></div>
                  </div>
                </div>
              </div>

              {error && (
                <div class="alert alert-error">
                  <span>{error}</span>
                </div>
              )}

              {binPath && (
                <div class="alert alert-success">
                  <span>✅ Compilation terminée ! Le firmware est prêt.</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Actions */}
        <div class="modal-action">
          {step === "config" && (
            <>
              <button class="btn" onClick={onClose}>Annuler</button>
              <button class="btn btn-primary" onClick={handleNext}>
                Compiler
              </button>
            </>
          )}

          {step === "compile" && !binPath && !error && (
            <button class="btn btn-disabled">
              <span class="loading loading-spinner"></span>
              Compilation en cours...
            </button>
          )}

          {step === "compile" && binPath && (
            <>
              <button class="btn" onClick={onClose}>Fermer</button>
              <a
                href={`/api/esphome/compile/${compileJobId}/firmware.bin`}
                download
                class="btn btn-primary gap-2"
              >
                <span>📥</span>
                Télécharger le firmware
              </a>
              <button
                class="btn btn-secondary gap-2"
                onClick={() => setShowFlasher(true)}
              >
                <span>⚡</span>
                Flash via USB
              </button>
              <button
                class="btn btn-accent gap-2"
                onClick={() => setShowOtaDialog(true)}
              >
                <span>📡</span>
                OTA (Wi-Fi)
              </button>
            </>
          )}

          {step === "compile" && error && (
            <>
              <button class="btn" onClick={onClose}>Fermer</button>
              <button class="btn btn-warning" onClick={() => setStep("config")}>
                Modifier la configuration
              </button>
            </>
          )}
        </div>
      </div>
      
      {/* Flasher ESP Web Serial */}
      {showFlasher && compileJobId && (
        <EspFlasher
          jobId={compileJobId}
          onClose={() => setShowFlasher(false)}
        />
      )}
      
      {/* Dialog OTA */}
      {showOtaDialog && (
        <div class="modal modal-open">
          <div class="modal-box">
            <h3 class="font-bold text-lg mb-4">📡 OTA ESPHome (Wi-Fi)</h3>
            
            <div class="form-control mb-4">
              <label class="label">
                <span class="label-text">Adresse IP de l'ESP</span>
              </label>
              <input
                type="text"
                class="input input-bordered"
                placeholder="192.168.1.100"
                value={otaIp}
                onInput={(e) => setOtaIp((e.target as HTMLInputElement).value)}
                disabled={otaInProgress}
              />
            </div>
            
            <div class="form-control mb-4">
              <label class="label">
                <span class="label-text">Mot de passe OTA (depuis YAML)</span>
              </label>
              <input
                type="password"
                class="input input-bordered"
                placeholder="optionnel"
                value={otaPassword}
                onInput={(e) => setOtaPassword((e.target as HTMLInputElement).value)}
                disabled={otaInProgress}
              />
            </div>
            
            {otaInProgress && (
              <div class="mb-4">
                <progress
                  class="progress progress-primary w-full"
                  value={otaProgress}
                  max="100"
                ></progress>
                <p class="text-sm text-center mt-2">{otaMessage}</p>
              </div>
            )}
            
            {error && (
              <div class="alert alert-error mb-4">
                <span>{error}</span>
              </div>
            )}
            
            <div class="modal-action">
              <button
                class="btn"
                onClick={() => setShowOtaDialog(false)}
                disabled={otaInProgress}
              >
                Annuler
              </button>
              <button
                class="btn btn-primary"
                onClick={handleOta}
                disabled={otaInProgress || !otaIp.trim()}
              >
                {otaInProgress ? "En cours..." : "Flasher"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

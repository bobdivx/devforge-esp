import { t } from "../i18n";
/**
 * Client API Native ESPHome-style
 * Communication directe HTTP/WebSocket avec les ESP
 */

export interface EspStatus {
  device_id: string;
  fw_version: string;
  chip: string;
  uptime_ms: number;
  free_heap: number;
  wifi_ssid: string;
  wifi_rssi: number;
  wifi_ip: string;
  mqtt_enabled: boolean;
  mqtt_connected: boolean;
  native_api: boolean;
}

export interface EspSensor {
  id: string;
  name: string;
  type: string;
  value: number;
  unit: string;
  last_read_ms: number;
}

export interface EspActuator {
  id: string;
  name: string;
  type: string;
  state: boolean | number;
}

export interface EspLogEntry {
  ts: number;
  level: string;
  msg: string;
}

export interface CommandRequest {
  cmd: "ping" | "read" | "reboot" | "toggle" | "on" | "off";
  token: string;
  target?: string;
  value?: unknown;
}

export interface CommandResponse {
  cmd: string;
  status: "ok" | "error";
  message?: string;
  error?: string;
}

/**
 * Client API Native pour un ESP
 */
export class EspNativeClient {
  private baseUrl: string;
  private token: string;
  private ws: WebSocket | null = null;
  private logCallbacks: ((entry: EspLogEntry) => void)[] = [];

  constructor(hostOrIp: string, token: string = "") {
    // Normaliser l'URL
    if (!hostOrIp.startsWith("http")) {
      this.baseUrl = `http://${hostOrIp}`;
    } else {
      this.baseUrl = hostOrIp;
    }
    this.token = token;
  }

  /**
   * Tester la disponibilité de l'ESP
   */
  async probe(): Promise<boolean> {
    try {
      const response = await fetch(`${this.baseUrl}/api/status`, {
        signal: AbortSignal.timeout(3000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * Obtenir le statut de l'ESP
   */
  async getStatus(): Promise<EspStatus> {
    const response = await fetch(`${this.baseUrl}/api/status`);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }
    return response.json();
  }

  /**
   * Lire les capteurs
   */
  async getSensors(): Promise<{ sensors: EspSensor[] }> {
    const response = await fetch(`${this.baseUrl}/api/sensors`);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return response.json();
  }

  /**
   * Obtenir les logs récents
   */
  async getLogs(): Promise<{ logs: EspLogEntry[] }> {
    const response = await fetch(`${this.baseUrl}/api/logs`);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return response.json();
  }

  /**
   * Envoyer une commande
   */
  async sendCommand(cmd: CommandRequest): Promise<CommandResponse> {
    const response = await fetch(`${this.baseUrl}/api/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...cmd, token: this.token }),
    });
    
    const data = await response.json();
    
    if (!response.ok) {
      throw new Error(data.error || `HTTP ${response.status}`);
    }
    
    return data;
  }

  /**
   * Ping l'ESP
   */
  async ping(): Promise<CommandResponse> {
    return this.sendCommand({ cmd: "ping", token: this.token });
  }

  /**
   * Demander une lecture immédiate des capteurs
   */
  async readSensors(): Promise<CommandResponse> {
    return this.sendCommand({ cmd: "read", token: this.token });
  }

  /**
   * Redémarrer l'ESP
   */
  async reboot(): Promise<CommandResponse> {
    return this.sendCommand({ cmd: "reboot", token: this.token });
  }

  /**
   * Toggle un actionneur
   */
  async toggle(target?: string): Promise<CommandResponse> {
    return this.sendCommand({ cmd: "toggle", token: this.token, target });
  }

  /**
   * Connecter au flux de logs WebSocket
   */
  connectLogs(onLog: (entry: EspLogEntry) => void, onError?: (error: Error) => void): () => void {
    this.logCallbacks.push(onLog);

    if (!this.ws) {
      const wsUrl = this.baseUrl.replace("http://", "ws://").replace("https://", "wss://");
      this.ws = new WebSocket(`${wsUrl}:81/ws/logs`);

      this.ws.onmessage = (event) => {
        try {
          const entry: EspLogEntry = JSON.parse(event.data);
          this.logCallbacks.forEach((cb) => cb(entry));
        } catch (err) {
          console.error("Erreur parse log WebSocket:", err);
        }
      };

      this.ws.onerror = (event) => {
        if (onError) {
          onError(new Error("WebSocket error"));
        }
      };

      this.ws.onclose = () => {
        this.ws = null;
      };
    }

    // Retourne une fonction de désabonnement
    return () => {
      const index = this.logCallbacks.indexOf(onLog);
      if (index > -1) {
        this.logCallbacks.splice(index, 1);
      }
      if (this.logCallbacks.length === 0 && this.ws) {
        this.ws.close();
        this.ws = null;
      }
    };
  }

  /**
   * Polling simple des capteurs (alternative au WebSocket)
   */
  startPolling(intervalMs: number, onUpdate: (sensors: EspSensor[]) => void): () => void {
    const poll = async () => {
      try {
        const { sensors } = await this.getSensors();
        onUpdate(sensors);
      } catch (error) {
        console.error("Erreur polling:", error);
      }
    };

    const timer = setInterval(poll, intervalMs);
    void poll(); // Premier appel immédiat

    return () => clearInterval(timer);
  }
}

/**
 * Découverte automatique d'ESP sur le réseau local (mDNS simulé)
 * TODO: Implémenter avec mDNS réel côté firmware
 */
export async function discoverEspDevices(timeout: number = 5000): Promise<string[]> {
  // Pour l'instant, scan des IPs locales courantes
  const candidates = [
    "192.168.1.",
    "192.168.0.",
    "10.0.0.",
  ];

  const ips: string[] = [];
  const promises: Promise<void>[] = [];

  for (const prefix of candidates) {
    for (let i = 1; i < 255; i++) {
      const ip = `${prefix}${i}`;
      promises.push(
        (async () => {
          const client = new EspNativeClient(ip);
          if (await client.probe()) {
            ips.push(ip);
          }
        })(),
      );
    }
  }

  await Promise.race([
    Promise.allSettled(promises),
    new Promise((resolve) => setTimeout(resolve, timeout)),
  ]);

  return ips;
}

/**
 * Formater uptime en texte lisible
 */
export function formatUptime(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) return `${days}j ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  if (minutes > 0) return `${minutes}m ${seconds % 60}s`;
  return `${seconds}s`;
}

/**
 * Formater RSSI en qualité signal
 */
export function formatSignalQuality(rssi: number): { label: string; percent: number; color: string } {
  if (rssi >= -50) return { label: "Excellent", percent: 100, color: "success" };
  if (rssi >= -60) return { label: t("espNativeApi.very_good"), percent: 80, color: "success" };
  if (rssi >= -70) return { label: t("espNativeApi.good"), percent: 60, color: "warning" };
  if (rssi >= -80) return { label: t("espNativeApi.weak"), percent: 40, color: "warning" };
  return { label: t("espNativeApi.very_weak"), percent: 20, color: "error" };
}

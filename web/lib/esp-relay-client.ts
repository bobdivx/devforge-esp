/**
 * Client qui utilise le relay API côté serveur
 * Pour contourner HTTPS → HTTP mixed content
 */

export interface RelayResponse {
  ok: boolean;
  status: number;
  data?: string;
  error?: string;
  headers?: Record<string, string>;
}

export class EspRelayClient {
  private espUrl: string;
  private deviceToken: string;
  private relayUrl: string;

  constructor(espUrl: string, deviceToken: string) {
    this.espUrl = espUrl;
    this.deviceToken = deviceToken;
    this.relayUrl = "/api/esp-relay";
  }

  /**
   * Faire une requête HTTP via le relay serveur
   */
  async request(path: string, options: {
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {}): Promise<RelayResponse> {
    try {
      const response = await fetch(this.relayUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          espUrl: this.espUrl,
          path,
          method: options.method || "GET",
          headers: options.headers || {},
          body: options.body,
        }),
      });

      if (!response.ok) {
        throw new Error(`Relay error: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      return {
        ok: false,
        status: 0,
        error: error instanceof Error ? error.message : "Request failed",
      };
    }
  }

  /**
   * Obtenir le statut
   */
  async getStatus(): Promise<unknown> {
    const result = await this.request("/api/status");
    if (result.ok && result.data) {
      return JSON.parse(result.data);
    }
    throw new Error(result.error || "Failed to get status");
  }

  /**
   * Obtenir les capteurs
   */
  async getSensors(): Promise<unknown> {
    const result = await this.request("/api/sensors");
    if (result.ok && result.data) {
      return JSON.parse(result.data);
    }
    throw new Error(result.error || "Failed to get sensors");
  }

  /**
   * Obtenir les logs
   */
  async getLogs(): Promise<unknown> {
    const result = await this.request("/api/logs");
    if (result.ok && result.data) {
      return JSON.parse(result.data);
    }
    throw new Error(result.error || "Failed to get logs");
  }

  /**
   * Envoyer une commande
   */
  async sendCommand(cmd: string, extra: Record<string, unknown> = {}): Promise<unknown> {
    const result = await this.request("/api/command", {
      method: "POST",
      body: { cmd, token: this.deviceToken, ...extra },
    });
    if (result.ok && result.data) {
      return JSON.parse(result.data);
    }
    throw new Error(result.error || "Command failed");
  }

  /**
   * Ping
   */
  async ping(): Promise<unknown> {
    return this.sendCommand("ping");
  }

  /**
   * Lire les capteurs
   */
  async readSensors(): Promise<unknown> {
    return this.sendCommand("read");
  }

  /**
   * Reboot
   */
  async reboot(): Promise<unknown> {
    return this.sendCommand("reboot");
  }

  /**
   * Toggle
   */
  async toggle(target?: string): Promise<unknown> {
    return this.sendCommand("toggle", target ? { target } : {});
  }

  /**
   * Polling des capteurs
   */
  startPolling(intervalMs: number, onUpdate: (sensors: unknown) => void): () => void {
    const poll = async () => {
      try {
        const data = await this.getSensors();
        onUpdate(data);
      } catch (error) {
        console.error("Polling error:", error);
      }
    };

    const timer = setInterval(poll, intervalMs);
    void poll(); // Premier appel immédiat

    return () => clearInterval(timer);
  }
}

/**
 * Client pour communiquer avec l'ESP via le proxy WebSocket
 * Résout le problème HTTPS → HTTP en passant par le serveur
 */

export interface ProxyResponse {
  ok: boolean;
  status: number;
  data?: string;
  error?: string;
  headers?: Record<string, string>;
}

export class EspProxyClient {
  private ws: WebSocket | null = null;
  private espUrl: string;
  private deviceToken: string;
  private proxyUrl: string;
  private requestId = 0;
  private pendingRequests = new Map<number, {
    resolve: (value: ProxyResponse) => void;
    reject: (error: Error) => void;
  }>();
  private messageCallbacks: ((data: unknown) => void)[] = [];
  private connected = false;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 5;

  constructor(espUrl: string, deviceToken: string, proxyUrl?: string) {
    this.espUrl = espUrl;
    this.deviceToken = deviceToken;
    
    // URL du proxy : production ou dev
    if (proxyUrl) {
      this.proxyUrl = proxyUrl;
    } else {
      const loc = globalThis.location;
      if (loc && loc.protocol === "https:") {
        // En prod HTTPS, utiliser WSS vers le proxy
        this.proxyUrl = `wss://${loc.host}/esp-proxy`;
      } else {
        // En dev, utiliser WS local
        this.proxyUrl = "ws://localhost:8788";
      }
    }
  }

  /**
   * Initialiser la connexion WebSocket
   */
  async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        this.ws = new WebSocket(this.proxyUrl);

        this.ws.onopen = () => {
          console.log("[EspProxyClient] Connecté au proxy");
          // Envoyer l'initialisation
          this.send({
            type: "init",
            espUrl: this.espUrl,
            deviceToken: this.deviceToken,
          });
        };

        this.ws.onmessage = (event) => {
          try {
            const message = JSON.parse(event.data);
            
            if (message.type === "ready") {
              this.connected = true;
              this.reconnectAttempts = 0;
              console.log("[EspProxyClient] Prêt");
              resolve();
            }
            else if (message.type === "http-response") {
              const pending = this.pendingRequests.get(message.requestId);
              if (pending) {
                pending.resolve({
                  ok: message.ok,
                  status: message.status,
                  data: message.data,
                  error: message.error,
                  headers: message.headers,
                });
                this.pendingRequests.delete(message.requestId);
              }
            }
            else if (message.type === "error") {
              console.error("[EspProxyClient] Erreur:", message.message);
              if (message.requestId) {
                const pending = this.pendingRequests.get(message.requestId);
                if (pending) {
                  pending.reject(new Error(message.message));
                  this.pendingRequests.delete(message.requestId);
                }
              }
            }
            else {
              // Message générique (logs ESP, etc.)
              this.messageCallbacks.forEach((cb) => cb(message));
            }
          } catch (error) {
            console.error("[EspProxyClient] Erreur parse:", error);
          }
        };

        this.ws.onerror = (error) => {
          console.error("[EspProxyClient] Erreur WebSocket:", error);
          reject(new Error("Erreur connexion proxy"));
        };

        this.ws.onclose = () => {
          console.log("[EspProxyClient] Déconnecté");
          this.connected = false;
          
          // Tentative de reconnexion
          if (this.reconnectAttempts < this.maxReconnectAttempts) {
            this.reconnectAttempts++;
            setTimeout(() => {
              console.log(`[EspProxyClient] Reconnexion ${this.reconnectAttempts}/${this.maxReconnectAttempts}`);
              void this.connect().catch(() => undefined);
            }, 2000 * this.reconnectAttempts);
          }
        };
      } catch (error) {
        reject(error);
      }
    });
  }

  /**
   * Envoyer un message au proxy
   */
  private send(data: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(data));
    }
  }

  /**
   * Requête HTTP via le proxy
   */
  async request(path: string, options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {}): Promise<ProxyResponse> {
    if (!this.connected) {
      await this.connect();
    }

    return new Promise((resolve, reject) => {
      const reqId = ++this.requestId;
      
      this.pendingRequests.set(reqId, { resolve, reject });
      
      this.send({
        type: "http",
        requestId: reqId,
        path,
        method: options.method || "GET",
        headers: options.headers || {},
        body: options.body,
      });
      
      // Timeout après 10s
      setTimeout(() => {
        if (this.pendingRequests.has(reqId)) {
          this.pendingRequests.delete(reqId);
          reject(new Error("Timeout"));
        }
      }, 10000);
    });
  }

  /**
   * Créer un tunnel WebSocket pour les logs
   */
  streamLogs(onLog: (entry: unknown) => void): () => void {
    this.messageCallbacks.push(onLog);
    
    // Demander l'ouverture du tunnel
    this.send({ type: "ws-tunnel" });
    
    // Retourner fonction de désabonnement
    return () => {
      const index = this.messageCallbacks.indexOf(onLog);
      if (index > -1) {
        this.messageCallbacks.splice(index, 1);
      }
    };
  }

  /**
   * Fermer la connexion
   */
  disconnect(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.connected = false;
    this.pendingRequests.clear();
    this.messageCallbacks = [];
  }
}

/**
 * API native du firmware dfesp via le serveur (le navigateur HTTPS ne peut pas appeler http://10.x).
 * POST /api/devices/:id/native  → relais vers une IP privée, chemins en liste blanche.
 * POST /api/devices/:id/detect  → IP remontée, adresse locale, saisie ou <deviceKey>.local (mDNS).
 */
import { apiJson } from "./spaces";

export interface NativeResult {
  ok: boolean;
  status: number;
  data?: string;
  error?: string;
  ip?: string;
}

export interface DetectAttempt {
  host: string;
  ip?: string;
  via: string;
  result: string;
}

export interface DetectResult {
  ok: boolean;
  ip?: string;
  localUrl?: string;
  via?: string;
  tried: DetectAttempt[];
}

export async function nativeCall<T = unknown>(
  deviceId: string,
  path: string,
  options: { method?: "GET" | "POST"; body?: Record<string, string | number> } = {},
): Promise<T> {
  const result = await apiJson<NativeResult>(`/api/devices/${encodeURIComponent(deviceId)}/native`, {
    method: "POST",
    body: JSON.stringify({ path, method: options.method || "GET", body: options.body }),
  });
  if (!result.ok) {
    throw new Error(result.error || (result.status ? `La carte a répondu ${result.status}.` : "Carte injoignable."));
  }
  try {
    return JSON.parse(result.data || "null") as T;
  } catch {
    throw new Error("Réponse illisible de la carte.");
  }
}

export function detectDevice(deviceId: string, address?: string): Promise<DetectResult> {
  return apiJson<DetectResult>(`/api/devices/${encodeURIComponent(deviceId)}/detect`, {
    method: "POST",
    body: JSON.stringify(address ? { address } : {}),
  });
}

export const VIA_LABEL: Record<string, string> = {
  saisie: "adresse saisie",
  "ip-remontee": "IP remontée par la carte",
  "adresse-locale": "adresse enregistrée",
  mdns: "mDNS",
};

/**
 * Support YAML !secret (façon ESPHome)
 * Injecte valeurs depuis Admin → Wi-Fi par défaut
 */

import { getAllWifiSecretsDecrypted } from "./turso-store.mjs";

/**
 * Résout les !secret dans un objet de configuration
 * @param {any} obj - Objet de config YAML parsé
 * @returns {Promise<any>} Objet avec secrets résolus
 */
export async function resolveSecrets(obj) {
  if (!obj || typeof obj !== "object") return obj;
  
  const secrets = await loadSecrets();
  
  function resolve(value) {
    if (typeof value === "string" && value.startsWith("!secret ")) {
      const key = value.slice(8).trim();
      if (secrets[key] !== undefined) {
        return secrets[key];
      }
      console.warn(`⚠️  Secret non trouvé : ${key}`);
      return value;
    }
    if (Array.isArray(value)) {
      return value.map(resolve);
    }
    if (value && typeof value === "object") {
      const resolved = {};
      for (const [k, v] of Object.entries(value)) {
        resolved[k] = resolve(v);
      }
      return resolved;
    }
    return value;
  }
  
  return resolve(obj);
}

/**
 * Charge les secrets depuis Turso
 * @returns {Promise<Record<string, string>>}
 */
async function loadSecrets() {
  const wifiSecrets = await getAllWifiSecretsDecrypted();
  const secrets = {};
  
  if (wifiSecrets.length > 0) {
    const primary = wifiSecrets.sort((a, b) => b.priority - a.priority)[0];
    secrets["wifi_ssid"] = primary.ssid;
    secrets["wifi_password"] = primary.password;
  }
  
  // Futur : autres secrets (MQTT, API keys, etc.)
  
  return secrets;
}

/**
 * Vérifie si une valeur contient un !secret non résolu
 * @param {any} value - Valeur à vérifier
 * @returns {boolean}
 */
export function hasUnresolvedSecrets(value) {
  if (typeof value === "string" && value.startsWith("!secret ")) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some(hasUnresolvedSecrets);
  }
  if (value && typeof value === "object") {
    return Object.values(value).some(hasUnresolvedSecrets);
  }
  return false;
}

/**
 * Parser et validator YAML pour DevForgeESP
 * Format inspiré d'ESPHome mais simplifié
 */

export interface ParsedYaml {
  dfesp?: {
    name?: string;
    friendly_name?: string;
  };
  esp32?: {
    board?: string;
  };
  esp8266?: {
    board?: string;
  };
  wifi?: {
    ssid?: string;
    password?: string;
  };
  mqtt?: {
    broker?: string;
    topic_prefix?: string;
    telemetry?: string;
    command?: string;
  };
  api?: {
    local_url?: string;
    token?: string;
  };
  sensor?: Array<{
    platform?: string;
    id?: string;
    name?: string;
    [key: string]: unknown;
  }>;
  bus?: Array<{
    bus?: string;
    address?: string;
    name?: string;
  }>;
  gpio?: Record<string, unknown>;
}

/**
 * Parse simple d'un YAML vers objet
 * Note : Parser basique, pas un parser YAML complet
 */
export function parseYaml(content: string): ParsedYaml {
  const result: ParsedYaml = {};
  const lines = content.split("\n");
  
  let currentSection: string | null = null;
  let currentArray: unknown[] | null = null;
  let currentObject: Record<string, unknown> | null = null;

  for (const line of lines) {
    // Ignorer commentaires et lignes vides
    if (line.trim().startsWith("#") || line.trim() === "") continue;

    // Section racine (pas d'indentation)
    const rootMatch = line.match(/^([a-z_]+):\s*(.*)$/);
    if (rootMatch) {
      currentSection = rootMatch[1];
      const value = rootMatch[2].trim();
      
      if (value === "") {
        // Section avec enfants
        if (currentSection === "sensor" || currentSection === "bus") {
          currentArray = [];
          result[currentSection as keyof ParsedYaml] = currentArray as never;
        } else {
          currentObject = {};
          result[currentSection as keyof ParsedYaml] = currentObject as never;
        }
      } else {
        // Valeur directe
        result[currentSection as keyof ParsedYaml] = value as never;
      }
      continue;
    }

    // Élément de liste
    const listMatch = line.match(/^\s+- (.+)$/);
    if (listMatch && currentArray) {
      currentArray.push(listMatch[1].trim());
      continue;
    }

    // Propriété indentée
    const propMatch = line.match(/^\s+([a-z_]+):\s*(.*)$/);
    if (propMatch && currentObject) {
      const key = propMatch[1];
      const value = propMatch[2].trim();
      
      // Retirer guillemets si présents
      let cleanValue: string | number = value;
      if ((value.startsWith('"') && value.endsWith('"')) || 
          (value.startsWith("'") && value.endsWith("'"))) {
        cleanValue = value.slice(1, -1);
      } else if (!isNaN(Number(value))) {
        cleanValue = Number(value);
      }
      
      currentObject[key] = cleanValue;
    }
  }

  return result;
}

/**
 * Sérialiser objet vers YAML
 */
export function stringifyYaml(obj: ParsedYaml, indent: number = 0): string {
  const spaces = "  ".repeat(indent);
  let result = "";

  for (const [key, value] of Object.entries(obj)) {
    if (value === null || value === undefined) continue;

    if (Array.isArray(value)) {
      result += `${spaces}${key}:\n`;
      for (const item of value) {
        if (typeof item === "object") {
          result += `${spaces}  - ${stringifyYaml(item as ParsedYaml, indent + 2)}`;
        } else {
          result += `${spaces}  - ${item}\n`;
        }
      }
    } else if (typeof value === "object") {
      result += `${spaces}${key}:\n`;
      result += stringifyYaml(value as ParsedYaml, indent + 1);
    } else {
      const needsQuotes = typeof value === "string" && (
        value.includes(":") || 
        value.includes("#") || 
        value.includes(" ") ||
        value === ""
      );
      const formatted = needsQuotes ? `"${value}"` : value;
      result += `${spaces}${key}: ${formatted}\n`;
    }
  }

  return result;
}

/**
 * Valider un YAML DevForgeESP
 */
export function validateDevForgeYaml(content: string): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  try {
    const parsed = parseYaml(content);

    // Vérifications obligatoires
    if (!parsed.dfesp?.name) {
      errors.push("Le champ 'dfesp.name' est obligatoire");
    }

    if (!parsed.esp32 && !parsed.esp8266) {
      errors.push("Une section 'esp32' ou 'esp8266' est requise");
    }

    if (!parsed.wifi) {
      errors.push("La section 'wifi' est obligatoire");
    }

    if (!parsed.mqtt) {
      errors.push("La section 'mqtt' est obligatoire");
    }

  } catch (err) {
    errors.push(`Erreur de parsing : ${err instanceof Error ? err.message : "inconnu"}`);
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

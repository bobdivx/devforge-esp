/**
 * Réglages Grok Puck : un seul binaire, valeurs lues en NVS par le firmware.
 * Protocole série ASCII « PUCK … » (USB-C). Aucune clé xAI ne transite ici.
 */
export const PUCK_ROTATIONS = [0, 90, 180, 270] as const;
export type PuckRotation = (typeof PUCK_ROTATIONS)[number];
export const PUCK_ROTATION_DEFAULT: PuckRotation = 0;

export function isPuckRotation(value: unknown): value is PuckRotation {
  const n = typeof value === "number" ? value : Number(value);
  return n === 0 || n === 90 || n === 180 || n === 270;
}

/** Sans réglage, ou valeur illisible : 0° (boîtier v2.2, confirmé sur la carte). */
export function puckRotationOrDefault(value: unknown): PuckRotation {
  return isPuckRotation(value) ? value : PUCK_ROTATION_DEFAULT;
}

export function formatPuckGet(): string {
  return "PUCK GET\n";
}

export function formatPuckPing(): string {
  return "PUCK PING\n";
}

export function formatPuckSet(values: { rotation: PuckRotation }): string {
  return `PUCK SET rotation=${values.rotation}\n`;
}

export type PuckReply =
  | { type: "cfg"; rotation: PuckRotation }
  | { type: "ok"; restart: boolean }
  | { type: "pong" }
  | { type: "err"; code: string }
  | { type: "ignore" };

/** Parse une ligne reçue du firmware. Les journaux ESP-IDF sont ignorés. */
export function parsePuckReply(line: string): PuckReply {
  const raw = String(line || "").replace(/\r$/, "").trim();
  if (!/^PUCK\b/i.test(raw)) return { type: "ignore" };
  const body = raw.replace(/^PUCK\s+/i, "");
  if (/^PONG\b/i.test(body)) return { type: "pong" };
  const err = body.match(/^ERR\s+([a-z0-9_]+)/i);
  if (err) return { type: "err", code: err[1].toLowerCase() };
  const ok = body.match(/^OK(?:\s+restart\s*=\s*([01]))?$/i);
  if (ok) return { type: "ok", restart: ok[1] === "1" };
  const cfg = body.match(/^CFG\b(.*)$/i);
  if (cfg) {
    const rot = cfg[1].match(/rotation\s*=\s*(-?\d+)/i);
    const rotation = puckRotationOrDefault(rot ? Number(rot[1]) : undefined);
    return { type: "cfg", rotation };
  }
  return { type: "ignore" };
}

type SerialPortLike = {
  readable?: ReadableStream<Uint8Array> | null;
  writable?: WritableStream<Uint8Array> | null;
  open?: (options: { baudRate: number }) => Promise<void>;
  close?: () => Promise<void>;
};

export interface ApplyPuckSettingsOptions {
  timeoutMs?: number;
  settleMs?: number;
}

/**
 * Envoie les réglages sur un port déjà choisi (après un flash, ou pour un
 * « appliquer les réglages » sans reflasher). Rouvre le port à 115200.
 */
export async function applyPuckSettingsOnPort(
  port: SerialPortLike,
  values: { rotation: PuckRotation },
  opts: ApplyPuckSettingsOptions = {},
): Promise<{ rotation: PuckRotation; restart: boolean }> {
  const timeoutMs = opts.timeoutMs ?? 12000;
  const settleMs = opts.settleMs ?? 2500;
  const rotation = puckRotationOrDefault(values.rotation);
  if (!isPuckRotation(rotation)) {
    throw new Error("invalid_rotation");
  }

  try {
    await port.close?.();
  } catch {
    /* déjà fermé après le flash */
  }
  if (typeof port.open !== "function") {
    throw new Error("serial_closed");
  }
  await port.open({ baudRate: 115200 });
  if (!port.readable || !port.writable) {
    try {
      await port.close?.();
    } catch {
      /* ignore */
    }
    throw new Error("serial_closed");
  }

  const reader = port.readable.getReader();
  const writer = port.writable.getWriter();
  const decoder = new TextDecoder();
  let buffer = "";
  const pending: string[] = [];

  const readLine = async (deadline: number): Promise<string | null> => {
    if (pending.length) return pending.shift() as string;
    while (Date.now() < deadline) {
      const remain = Math.max(1, deadline - Date.now());
      const result = await Promise.race([
        reader.read(),
        new Promise<{ done: true; value: undefined }>((resolve) => setTimeout(() => resolve({ done: true, value: undefined }), remain)),
      ]);
      if ("value" in result && result.value) {
        buffer += decoder.decode(result.value, { stream: true });
        const parts = buffer.split("\n");
        buffer = parts.pop() || "";
        for (const part of parts) {
          const line = part.replace(/\r$/, "");
          if (line.length) pending.push(line);
        }
        if (pending.length) return pending.shift() as string;
      }
    }
    return null;
  };

  try {
    await new Promise((r) => setTimeout(r, settleMs));
    const deadline = Date.now() + timeoutMs;
    await writer.write(new TextEncoder().encode(formatPuckSet({ rotation })));
    while (Date.now() < deadline) {
      const line = await readLine(deadline);
      if (line == null) break;
      const parsed = parsePuckReply(line);
      if (parsed.type === "ok") return { rotation, restart: parsed.restart };
      if (parsed.type === "err") throw new Error(parsed.code);
    }
    throw new Error("timeout");
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
    try {
      writer.releaseLock();
    } catch {
      /* ignore */
    }
    try {
      await port.close?.();
    } catch {
      /* ignore */
    }
  }
}

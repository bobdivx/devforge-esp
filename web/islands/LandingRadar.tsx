/** @jsxImportSource preact */
/** Vitrine : le vrai composant radar (RadarScope) alimenté par deux cibles simulées. */
import { useEffect, useState } from "preact/hooks";
import { RadarScope } from "./RadarScope";
import type { RadarEntity, RadarState } from "../lib/radar-live";

const ENTITIES: RadarEntity[] = ([1, 2] as const).flatMap((n): RadarEntity[] => [
  { key: n * 10 + 1, domain: "sensor", objectId: `target_${n}_distance`, name: `Target ${n} distance`, unit: "m" },
  { key: n * 10 + 2, domain: "sensor", objectId: `target_${n}_angle`, name: `Target ${n} angle`, unit: "°" },
  { key: n * 10 + 3, domain: "sensor", objectId: `target_${n}_speed`, name: `Target ${n} speed`, unit: "km/h" },
  ]).concat([{ key: 99, domain: "number", objectId: "max_distance", name: "Max distance", unit: "m" }]);

function stateAt(ms: number): RadarState {
  const s = ms / 1000;
  const at = ms;
  const d1 = 3.2 + Math.sin(s / 3) * 1.6;
  const a1 = Math.sin(s / 2.2) * 42;
  const d2 = 5.6 - ((s * 0.5) % 4.4);
  const a2 = -18 + Math.cos(s / 4) * 10;
  const v = (value: number) => ({ value: Math.round(value * 100) / 100, at });
  return {
    entities: ENTITIES,
    values: { 99: v(6), 11: v(d1), 12: v(a1), 13: v(Math.abs(Math.cos(s / 3)) * 4), 21: v(d2), 22: v(a2), 23: v(1.8) },
    history: {},
  };
}

export function LandingRadar() {
  const [state, setState] = useState<RadarState>(() => stateAt(4000));
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t0 = Date.now() - 4000;
    const id = setInterval(() => setState(stateAt(Date.now() - t0)), 250);
    return () => clearInterval(id);
  }, []);
  return <RadarScope state={state} compact />;
}

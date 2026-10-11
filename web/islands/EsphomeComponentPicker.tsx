import { useEffect, useMemo, useState } from "preact/hooks";
import { choices, loadReference, searchChoices, type RefChoice, type Reference } from "../lib/esphome-components";

const BUS_FILTERS: { id: string; label: string }[] = [
  { id: "", label: "Tous" },
  { id: "i2c", label: "I²C" },
  { id: "uart", label: "UART" },
  { id: "spi", label: "SPI" },
  { id: "one_wire", label: "1-Wire" },
  { id: "gpio", label: "GPIO" },
];

const DOMAIN_LABEL: Record<string, string> = {
  sensor: "Capteur",
  binary_sensor: "Capteur binaire",
  switch: "Interrupteur",
  light: "Lumière",
  output: "Sortie",
  fan: "Ventilateur",
  cover: "Volet",
  climate: "Climat",
  display: "Écran",
  number: "Nombre",
  select: "Choix",
  button: "Bouton",
  text_sensor: "Texte",
  lock: "Serrure",
  touchscreen: "Écran tactile",
  speaker: "Haut-parleur",
  microphone: "Micro",
  media_player: "Lecteur",
  stepper: "Moteur pas à pas",
  one_wire: "Bus 1-Wire",
};

export function domainLabel(domain: string | null) {
  if (!domain) return "Composant";
  return DOMAIN_LABEL[domain] || domain;
}

const BUS_LABEL: Record<string, string> = { i2c: "I²C", uart: "UART", spi: "SPI", one_wire: "1-Wire", i2s_audio: "I²S", modbus: "Modbus", canbus: "CAN" };

export function ChoiceBadges({ choice }: { choice: Pick<RefChoice, "bus" | "pinKeys" | "domain"> }) {
  return (
    <span class="flex flex-wrap gap-1">
      <span class="badge badge-ghost badge-sm">{domainLabel(choice.domain)}</span>
      {choice.bus.filter((b) => BUS_LABEL[b]).map((b) => (
        <span key={b} class="badge badge-outline badge-sm">
          {BUS_LABEL[b]}
        </span>
      ))}
      {!choice.bus.length && choice.pinKeys.length ? <span class="badge badge-outline badge-sm">GPIO</span> : null}
    </span>
  );
}

/**
 * Choix d'un composant dans le référentiel ESPHome officiel (recherche, filtres bus / domaine).
 * `selected` : clés « nom/domaine » déjà choisies (mode bascule) ; sinon simple sélection.
 */
export function EsphomeComponentPicker({
  onPick,
  selected,
  title = "Composants ESPHome",
  pageSize = 24,
  browse = false,
}: {
  onPick?: (choice: RefChoice) => void;
  selected?: string[];
  title?: string;
  pageSize?: number;
  /** Mode catalogue : tuiles vers la doc, pas de sélection. */
  browse?: boolean;
}) {
  const [ref, setRef] = useState<Reference | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [bus, setBus] = useState("");
  const [domain, setDomain] = useState("");
  const [limit, setLimit] = useState(pageSize);

  useEffect(() => {
    loadReference()
      .then(setRef)
      .catch((err) => setError(err instanceof Error ? err.message : "Référentiel indisponible."));
  }, []);

  const all = useMemo(() => (ref ? choices(ref) : []), [ref]);
  const domains = useMemo(() => [...new Set(all.map((c) => c.domain).filter(Boolean) as string[])].sort((a, b) => domainLabel(a).localeCompare(domainLabel(b))), [all]);
  const found = useMemo(() => searchChoices(all, q, { bus, domain }), [all, q, bus, domain]);

  useEffect(() => setLimit(pageSize), [q, bus, domain, pageSize]);

  if (error) return <p class="rounded-2xl border border-error/40 bg-error/10 px-3 py-2 text-sm">{error}</p>;
  if (!ref) return <p class="text-sm opacity-70">Chargement du référentiel ESPHome…</p>;

  return (
    <div class="flex flex-col gap-3" data-testid="esphome-picker">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <p class="text-sm font-semibold">{title}</p>
        <p class="text-xs opacity-60">
          {all.length} choix · ESPHome {ref.esphomeVersion} ·{" "}
          <a class="link" href="https://github.com/esphome/esphome" target="_blank" rel="noreferrer">
            source officielle (MIT)
          </a>
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <input
          class="input input-bordered min-h-11 flex-1 rounded-2xl"
          type="search"
          placeholder="Rechercher : bme280, relais, ld2450…"
          value={q}
          onInput={(e) => setQ((e.currentTarget as HTMLInputElement).value)}
          aria-label="Rechercher un composant ESPHome"
        />
        <select class="select select-bordered min-h-11 rounded-2xl" value={domain} onChange={(e) => setDomain((e.currentTarget as HTMLSelectElement).value)} aria-label="Domaine">
          <option value="">Tous les domaines</option>
          {domains.map((d) => (
            <option key={d} value={d}>
              {domainLabel(d)}
            </option>
          ))}
        </select>
      </div>
      <div class="flex flex-wrap gap-1.5" role="group" aria-label="Bus">
        {BUS_FILTERS.map((f) => (
          <button key={f.id} type="button" class={`btn btn-sm rounded-full ${bus === f.id ? "btn-primary" : "btn-ghost border border-base-300"}`} onClick={() => setBus(f.id)}>
            {f.label}
          </button>
        ))}
      </div>
      <div class="tile-grid">
        {found.slice(0, limit).map((c) => {
          const on = selected?.includes(c.key);
          const body = (
            <div class="record-tile-body">
              <div class="record-tile-head">
                <span class="record-tile-icon" aria-hidden="true">
                  {c.overlay?.id ? "★" : c.bus[0] ? (BUS_LABEL[c.bus[0]] || "•").slice(0, 3) : "IO"}
                </span>
                <div class="record-tile-meta">
                  <span class="record-tile-title">{c.overlay?.name || c.name}</span>
                  <span class="record-tile-hint font-mono">
                    {c.name}
                    {c.domain ? ` · ${c.domain}` : ""}
                  </span>
                </div>
              </div>
              <ChoiceBadges choice={c} />
              {c.overlay ? <p class="mt-1 text-xs opacity-70">{c.overlay.summary}</p> : null}
              {c.component.external ? <p class="mt-1 text-xs opacity-70">Composant externe DevForge</p> : null}
            </div>
          );
          if (browse) {
            return (
              <a key={c.key} class="record-tile text-left" href={c.doc || "https://esphome.io/components/"} target="_blank" rel="noreferrer">
                {body}
              </a>
            );
          }
          return (
            <button key={c.key} type="button" class={`record-tile text-left ${on ? "ring-2 ring-primary" : ""}`} aria-pressed={on} onClick={() => onPick?.(c)}>
              {body}
            </button>
          );
        })}
      </div>
      {found.length > limit ? (
        <button type="button" class="btn btn-ghost rounded-2xl" onClick={() => setLimit(limit + pageSize * 2)}>
          Afficher plus ({found.length - limit} restants)
        </button>
      ) : null}
      {!found.length ? <p class="text-sm opacity-70">Aucun composant ne correspond.</p> : null}
    </div>
  );
}

/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { Search, Filter, ExternalLink, Zap } from "lucide-preact";
import { apiJson } from "../lib/spaces";

interface CatalogDevice {
  id: string;
  slug: string;
  name: string;
  manufacturer: string;
  device_type: string;
  chip: string;
  image_url: string;
  source_url: string;
}

export function EsphomeCatalog() {
  const [devices, setDevices] = useState<CatalogDevice[]>([]);
  const [filtered, setFiltered] = useState<CatalogDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [chipFilter, setChipFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");

  useEffect(() => {
    void (async () => {
      try {
        const data = await apiJson<{ devices: CatalogDevice[] }>("/api/esphome/catalog");
        setDevices(data.devices || []);
        setFiltered(data.devices || []);
      } catch (err) {
        console.error("Erreur chargement catalogue:", err);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    let result = devices;
    if (search) {
      const term = search.toLowerCase();
      result = result.filter(
        (d) =>
          d.name.toLowerCase().includes(term) ||
          d.manufacturer.toLowerCase().includes(term) ||
          d.device_type.toLowerCase().includes(term)
      );
    }
    if (chipFilter) {
      result = result.filter((d) => d.chip.toLowerCase().includes(chipFilter.toLowerCase()));
    }
    if (typeFilter) {
      result = result.filter((d) => d.device_type.toLowerCase().includes(typeFilter.toLowerCase()));
    }
    setFiltered(result);
  }, [search, chipFilter, typeFilter, devices]);

  const chips = Array.from(new Set(devices.map((d) => d.chip).filter(Boolean))).sort();
  const types = Array.from(new Set(devices.map((d) => d.device_type).filter(Boolean))).sort();

  if (loading) {
    return (
      <div class="flex items-center justify-center py-12">
        <span class="loading loading-spinner loading-lg"></span>
      </div>
    );
  }

  return (
    <div>
      {/* Filtres */}
      <div class="mb-6 flex flex-col gap-3 sm:flex-row">
        <label class="input input-bordered flex flex-1 items-center gap-2 rounded-2xl">
          <Search size={18} />
          <input
            type="text"
            class="grow"
            placeholder="Rechercher un appareil..."
            value={search}
            onInput={(e) => setSearch((e.currentTarget as HTMLInputElement).value)}
          />
        </label>
        <select
          class="select select-bordered rounded-2xl"
          value={chipFilter}
          onChange={(e) => setChipFilter((e.currentTarget as HTMLSelectElement).value)}
        >
          <option value="">Toutes puces</option>
          {chips.map((chip) => (
            <option key={chip} value={chip}>
              {chip}
            </option>
          ))}
        </select>
        <select
          class="select select-bordered rounded-2xl"
          value={typeFilter}
          onChange={(e) => setTypeFilter((e.currentTarget as HTMLSelectElement).value)}
        >
          <option value="">Tous types</option>
          {types.map((type) => (
            <option key={type} value={type}>
              {type}
            </option>
          ))}
        </select>
      </div>

      {/* Résultats */}
      {filtered.length === 0 ? (
        <div class="surface flex flex-col items-center gap-3 py-12">
          <Filter size={48} class="text-base-content/25" />
          <p class="text-base-content/55">Aucun appareil trouvé</p>
        </div>
      ) : (
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((device) => (
            <a
              key={device.id}
              href={`/catalogue/${device.slug}`}
              class="surface group flex flex-col gap-3 p-4 transition-all hover:shadow-lg"
            >
              {device.image_url ? (
                <img
                  src={device.image_url}
                  alt={device.name}
                  class="h-48 w-full rounded-xl object-contain"
                  loading="lazy"
                />
              ) : (
                <div class="flex h-48 items-center justify-center rounded-xl bg-base-200">
                  <Zap size={48} class="text-base-content/25" />
                </div>
              )}
              <div class="flex-1">
                <h3 class="font-display font-bold group-hover:text-primary">{device.name}</h3>
                {device.manufacturer ? (
                  <p class="mt-1 text-sm text-base-content/65">{device.manufacturer}</p>
                ) : null}
                <div class="mt-2 flex flex-wrap gap-2">
                  {device.chip ? (
                    <span class="badge badge-sm">{device.chip}</span>
                  ) : null}
                  {device.device_type ? (
                    <span class="badge badge-sm badge-ghost">{device.device_type}</span>
                  ) : null}
                </div>
              </div>
              <div class="flex items-center justify-between">
                <span class="text-sm text-primary">Voir →</span>
                <a
                  href={device.source_url}
                  target="_blank"
                  rel="noopener"
                  class="text-base-content/45 hover:text-primary"
                  onClick={(e) => e.stopPropagation()}
                >
                  <ExternalLink size={16} />
                </a>
              </div>
            </a>
          ))}
        </div>
      )}

      {/* Footer GPL */}
      <div class="mt-8 rounded-2xl bg-base-200 p-4 text-center text-sm text-base-content/65">
        Configuration des appareils issue de{" "}
        <a
          href="https://github.com/esphome/esphome-devices"
          target="_blank"
          rel="noopener"
          class="link link-primary"
        >
          esphome-devices
        </a>
        {" · "}
        Licence{" "}
        <a
          href="https://www.gnu.org/licenses/gpl-3.0.html"
          target="_blank"
          rel="noopener"
          class="link link-primary"
        >
          GPL-3.0
        </a>
      </div>
    </div>
  );
}

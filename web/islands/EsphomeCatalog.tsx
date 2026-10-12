/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { Search, Filter, ExternalLink, Zap, ArrowLeft, Copy, CheckCircle } from "lucide-preact";
import { CatalogueTabs } from "./ComponentsCatalog";
import { apiJson } from "../lib/spaces";
import { t } from "../i18n";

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

interface DeviceDetail extends CatalogDevice {
  yaml_content: string;
}

function EsphomeDeviceDetailInline({ slug, onBack }: { slug: string; onBack: () => void }) {
  const [device, setDevice] = useState<DeviceDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const data = await apiJson<{ device: DeviceDetail }>(`/api/esphome/catalog/${slug}`);
        setDevice(data.device);
      } catch (err) {
        console.error("Erreur chargement device:", err);
      } finally {
        setLoading(false);
      }
    })();
  }, [slug]);

  async function copyYaml() {
    if (!device?.yaml_content) return;
    try {
      await navigator.clipboard.writeText(device.yaml_content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Erreur copie:", err);
    }
  }

  if (loading) {
    return (
      <div class="flex items-center justify-center py-12">
        <span class="loading loading-spinner loading-lg"></span>
      </div>
    );
  }

  if (!device) {
    return (
      <div class="surface flex flex-col items-center gap-3 py-12">
        <p class="text-lg text-base-content/55">{t("common.device_not_found")}</p>
        <button onClick={onBack} class="btn btn-primary rounded-2xl">
          <ArrowLeft size={18} /> {t("common.back_catalog")}
        </button>
      </div>
    );
  }

  return (
    <div class="flex flex-col gap-6">
      <div class="flex items-center gap-3">
        <button onClick={onBack} class="btn btn-ghost btn-sm rounded-2xl">
          <ArrowLeft size={18} />
        </button>
        <h1 class="font-display text-3xl font-bold">{device.name}</h1>
      </div>

      <div class="grid gap-6 lg:grid-cols-2">
        <div class="surface flex flex-col gap-4 p-6">
          {device.image_url ? (
            <img
              src={device.image_url}
              alt={device.name}
              class="h-64 w-full rounded-xl object-contain"
            />
          ) : (
            <div class="flex h-64 items-center justify-center rounded-xl bg-base-200">
              <Zap size={48} class="text-base-content/25" />
            </div>
          )}
          
          <div class="flex flex-col gap-2">
            {device.manufacturer ? (
              <div>
                <span class="text-sm font-semibold text-base-content/65">{t("esphomeCatalog.manufacturer")}</span>
                <p class="font-medium">{device.manufacturer}</p>
              </div>
            ) : null}
            {device.chip ? (
              <div>
                <span class="text-sm font-semibold text-base-content/65">{t("esphomeCatalog.chip")}</span>
                <p class="font-medium">{device.chip}</p>
              </div>
            ) : null}
            {device.device_type ? (
              <div>
                <span class="text-sm font-semibold text-base-content/65">Type</span>
                <p class="font-medium">{device.device_type}</p>
              </div>
            ) : null}
          </div>

          <a
            href={device.source_url}
            target="_blank"
            rel="noopener"
            class="btn btn-outline btn-sm rounded-2xl"
          >
            <ExternalLink size={16} />
            {t("esphomeCatalog.esphome_devices_source")}
          </a>
        </div>

        <div class="surface flex flex-col gap-4 p-6">
          <div class="flex items-center justify-between">
            <h2 class="font-display text-xl font-bold">{t("common.yaml_configuration")}</h2>
            <button
              type="button"
              class="btn btn-ghost btn-sm rounded-2xl"
              onClick={copyYaml}
            >
              {copied ? (
                <>
                  <CheckCircle size={16} />
                  {t("common.copied")}
                </>
              ) : (
                <>
                  <Copy size={16} />
                  {t("common.copy")}
                </>
              )}
            </button>
          </div>

          {device.yaml_content ? (
            <pre class="overflow-x-auto rounded-xl bg-base-200 p-4 text-sm">
              <code>{device.yaml_content}</code>
            </pre>
          ) : (
            <p class="text-base-content/55">{t("esphomeCatalog.yaml_not_available")}</p>
          )}
        </div>
      </div>

      <div class="rounded-2xl bg-base-200 p-4 text-center text-sm text-base-content/65">
        {t("esphomeCatalog.configuration_from")}{" "}
        <a href={device.source_url} target="_blank" rel="noopener" class="link link-primary">
          esphome-devices
        </a>
        {" · "}
        {t("esphomeCatalog.license")}{" "}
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

export function EsphomeCatalog() {
  const [devices, setDevices] = useState<CatalogDevice[]>([]);
  const [filtered, setFiltered] = useState<CatalogDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [chipFilter, setChipFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [detailSlug, setDetailSlug] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const d = params.get("d");
    if (d) setDetailSlug(d);
  }, []);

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

  function openDetail(slug: string) {
    setDetailSlug(slug);
    window.history.pushState({}, "", `/catalogue?d=${slug}`);
  }

  function closeDetail() {
    setDetailSlug(null);
    window.history.pushState({}, "", "/catalogue");
  }

  if (loading) {
    return (
      <div class="flex items-center justify-center py-12">
        <span class="loading loading-spinner loading-lg"></span>
      </div>
    );
  }

  if (detailSlug) {
    return <EsphomeDeviceDetailInline slug={detailSlug} onBack={closeDetail} />;
  }

  return (
    <div>
      <CatalogueTabs active="appareils" />
      {/* Header */}
      <div class="mb-6">
        <h1 class="font-display text-3xl font-bold">{t("common.esphome_catalog_2")}</h1>
        <p class="mt-2 text-base-content/65">
          {t("esphomeCatalog.over_786_compatible_off_shelf")}
        </p>
        <p class="mt-1 text-sm text-base-content/55">
          {t("esphomeCatalog.source")}{" "}
          <a
            href="https://github.com/esphome/esphome-devices"
            target="_blank"
            rel="noopener"
            class="link link-primary"
          >
            esphome-devices
          </a>
          {" · "}{t("esphomeCatalog.gpl_3_0_license")}
        </p>
      </div>
      {/* Filtres */}
      <div class="mb-6 flex flex-col gap-3 sm:flex-row">
        <label class="input input-bordered flex flex-1 items-center gap-2 rounded-2xl">
          <Search size={18} />
          <input
            type="text"
            class="grow"
            placeholder={t("esphomeCatalog.search_device")}
            value={search}
            onInput={(e) => setSearch((e.currentTarget as HTMLInputElement).value)}
          />
        </label>
        <select
          class="select select-bordered rounded-2xl"
          value={chipFilter}
          onChange={(e) => setChipFilter((e.currentTarget as HTMLSelectElement).value)}
        >
          <option value="">{t("esphomeCatalog.all_chips")}</option>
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
          <option value="">{t("esphomeCatalog.all_types")}</option>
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
          <p class="text-base-content/55">{t("common.no_devices_found")}</p>
        </div>
      ) : (
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((device) => (
            <button
              key={device.id}
              onClick={() => openDetail(device.slug)}
              class="surface group flex flex-col gap-3 p-4 text-left transition-all hover:shadow-lg"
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
                <span class="text-sm text-primary">{t("esphomeCatalog.view")}</span>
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
            </button>
          ))}
        </div>
      )}

      {/* Footer GPL */}
      <div class="mt-8 rounded-2xl bg-base-200 p-4 text-center text-sm text-base-content/65">
        {t("esphomeCatalog.device_configurations_from")}{" "}
        <a
          href="https://github.com/esphome/esphome-devices"
          target="_blank"
          rel="noopener"
          class="link link-primary"
        >
          esphome-devices
        </a>
        {" · "}
        {t("esphomeCatalog.license")}{" "}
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

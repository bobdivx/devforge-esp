import { useEffect, useState } from "preact/hooks";
import { LiveTile } from "../components/LiveTile";
import { EmptyState } from "../components/EmptyState";
import EsphomeWizard from "./EsphomeWizard";
import { t } from "../i18n";

interface Device {
  id: string;
  slug: string;
  name: string;
  brand: string;
  device_type: string;
  chip: string;
  image_url: string | null;
  source_url: string | null;
  description: string;
  license: string;
  yaml_content?: string | null;
  components?: Component[];
}

interface Component {
  id: string;
  slug: string;
  name: string;
  category: string;
  bus: string | null;
  icon: string;
  yaml_example?: string | null;
  doc_url?: string | null;
}

interface Stats {
  devices: number;
  components: number;
  brands: number;
}

export default function CataloguePage() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [selectedDevice, setSelectedDevice] = useState<Device | null>(null);
  const [showWizard, setShowWizard] = useState(false);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterChip, setFilterChip] = useState<string>("");
  const [filterBrand, setFilterBrand] = useState<string>("");

  useEffect(() => {
    loadCatalog();
    loadStats();
  }, []);

  async function loadCatalog() {
    try {
      const params = new URLSearchParams();
      if (searchQuery) params.set("search", searchQuery);
      if (filterChip) params.set("chip", filterChip);
      if (filterBrand) params.set("brand", filterBrand);
      
      const response = await fetch(`/api/esphome/catalog?${params}`);
      if (!response.ok) throw new Error(t("cataloguePage.couldn_t_load_catalog"));
      
      const data = await response.json();
      setDevices(data.devices || []);
    } catch (error) {
      console.error("Erreur catalogue:", error);
      setDevices([]);
    } finally {
      setLoading(false);
    }
  }

  async function loadStats() {
    try {
      const response = await fetch("/api/esphome/catalog/stats");
      if (response.ok) {
        const data = await response.json();
        setStats(data);
      }
    } catch (error) {
      console.error("Erreur stats:", error);
    }
  }

  async function loadDeviceDetail(slug: string) {
    try {
      const response = await fetch(`/api/esphome/devices/${slug}`);
      if (!response.ok) throw new Error(t("common.device_not_found"));
      
      const device = await response.json();
      setSelectedDevice(device);
    } catch (error) {
      console.error("Erreur détail:", error);
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const deviceSlug = params.get("d");
    const templateSlug = params.get("template");
    
    if (deviceSlug) {
      loadDeviceDetail(deviceSlug);
    }
    
    if (templateSlug) {
      loadDeviceDetail(templateSlug);
      setShowWizard(true);
      // Nettoyer l'URL
      params.delete("template");
      const url = new URL(window.location.href);
      url.search = params.toString();
      window.history.replaceState({}, "", url);
    }
  }, []);

  useEffect(() => {
    const debounce = setTimeout(() => {
      loadCatalog();
    }, 300);
    return () => clearTimeout(debounce);
  }, [searchQuery, filterChip, filterBrand]);

  const handleDeviceClick = (device: Device) => {
    loadDeviceDetail(device.slug);
    const url = new URL(window.location.href);
    url.searchParams.set("d", device.slug);
    window.history.pushState({}, "", url);
  };

  const handleCloseDetail = () => {
    setSelectedDevice(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("d");
    window.history.pushState({}, "", url);
  };

  const brands = Array.from(new Set(devices.map(d => d.brand))).sort();

  if (loading) {
    return (
      <div class="min-h-screen bg-base-200 flex items-center justify-center">
        <span class="loading loading-spinner loading-lg text-primary"></span>
      </div>
    );
  }

  // Création depuis un modèle : une page, pas une modale (le flash se fait en ligne dans ce panneau).
  if (showWizard && selectedDevice) {
    return (
      <div class="min-h-screen bg-base-200">
        <div class="container mx-auto px-4 py-6">
          <EsphomeWizard
            device={selectedDevice}
            onClose={() => {
              setShowWizard(false);
              const url = new URL(window.location.href);
              url.searchParams.delete("template");
              window.history.pushState({}, "", url);
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div class="min-h-screen bg-base-200">
      {/* Header */}
      <div class="bg-gradient-to-r from-primary to-secondary text-primary-content">
        <div class="container mx-auto px-4 py-12">
          <h1 class="text-5xl font-bold mb-4">{t("common.esphome_catalog")}</h1>
          <p class="text-xl opacity-90 mb-6">
            {t("cataloguePage.discover_hundreds_ready_use_configuratio")}
          </p>
          
          {stats && (
            <div class="stats shadow bg-base-100 text-base-content">
              <div class="stat">
                <div class="stat-figure text-primary">
                  <span class="text-4xl">📱</span>
                </div>
                <div class="stat-title">{t("common.devices")}</div>
                <div class="stat-value text-primary">{stats.devices}</div>
              </div>
              
              <div class="stat">
                <div class="stat-figure text-secondary">
                  <span class="text-4xl">🔧</span>
                </div>
                <div class="stat-title">{t("common.components")}</div>
                <div class="stat-value text-secondary">{stats.components}</div>
              </div>
              
              <div class="stat">
                <div class="stat-figure text-accent">
                  <span class="text-4xl">🏭</span>
                </div>
                <div class="stat-title">{t("cataloguePage.manufacturers")}</div>
                <div class="stat-value text-accent">{stats.brands}</div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Filtres */}
      <div class="container mx-auto px-4 py-6">
        <div class="card bg-base-100 shadow-lg mb-6">
          <div class="card-body">
            <div class="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div class="form-control">
                <label class="label">
                  <span class="label-text">{t("cataloguePage.search")}</span>
                </label>
                <input
                  type="text"
                  placeholder={t("cataloguePage.name_brand")}
                  class="input input-bordered"
                  value={searchQuery}
                  onInput={(e) => setSearchQuery((e.target as HTMLInputElement).value)}
                />
              </div>
              
              <div class="form-control">
                <label class="label">
                  <span class="label-text">{t("cataloguePage.manufacturer")}</span>
                </label>
                <select
                  class="select select-bordered"
                  value={filterBrand}
                  onChange={(e) => setFilterBrand((e.target as HTMLSelectElement).value)}
                >
                  <option value="">{t("common.all")}</option>
                  {brands.map(brand => (
                    <option key={brand} value={brand}>{brand}</option>
                  ))}
                </select>
              </div>
              
              <div class="form-control">
                <label class="label">
                  <span class="label-text">{t("cataloguePage.chip")}</span>
                </label>
                <select
                  class="select select-bordered"
                  value={filterChip}
                  onChange={(e) => setFilterChip((e.target as HTMLSelectElement).value)}
                >
                  <option value="">{t("cataloguePage.all")}</option>
                  <option value="esp32">ESP32</option>
                  <option value="esp8266">ESP8266</option>
                  <option value="esp32-c3">ESP32-C3</option>
                  <option value="esp32-s2">ESP32-S2</option>
                  <option value="esp32-s3">ESP32-S3</option>
                </select>
              </div>
              
              <div class="form-control">
                <label class="label">
                  <span class="label-text">&nbsp;</span>
                </label>
                <button
                  class="btn btn-ghost"
                  onClick={() => {
                    setSearchQuery("");
                    setFilterBrand("");
                    setFilterChip("");
                  }}
                >
                  {t("cataloguePage.reset")}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Grille d'appareils */}
      <div class="container mx-auto px-4 pb-12">
        {devices.length === 0 ? (
          <EmptyState
            icon="📦"
            title={t("common.no_devices_found")}
            message={t("cataloguePage.try_changing_your_filters_run")}
          />
        ) : (
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
            {devices.map((device) => (
              <LiveTile
                key={device.id}
                onClick={() => handleDeviceClick(device)}
                class="cursor-pointer hover:scale-105 transition-transform"
              >
                <div class="flex flex-col h-full">
                  {device.image_url && (
                    <figure class="px-4 pt-4">
                      <img
                        src={device.image_url}
                        alt={device.name}
                        class="rounded-lg h-32 w-full object-cover"
                      />
                    </figure>
                  )}
                  <div class="card-body flex-1">
                    <h2 class="card-title text-lg">
                      {device.name}
                      <div class="badge badge-secondary">{device.chip}</div>
                    </h2>
                    <p class="text-sm opacity-70">{device.brand}</p>
                    {device.description && (
                      <p class="text-sm line-clamp-2">{device.description}</p>
                    )}
                  </div>
                </div>
              </LiveTile>
            ))}
          </div>
        )}
      </div>

      {/* Modal détail */}
      {selectedDevice && (
        <div class="modal modal-open">
          <div class="modal-box max-w-4xl">
            <button
              class="btn btn-sm btn-circle btn-ghost absolute right-2 top-2"
              onClick={handleCloseDetail}
            >
              ✕
            </button>
            
            <h3 class="font-bold text-2xl mb-2">{selectedDevice.name}</h3>
            <p class="text-sm opacity-70 mb-4">
              {selectedDevice.brand} • {selectedDevice.chip}
            </p>
            
            {selectedDevice.image_url && (
              <img
                src={selectedDevice.image_url}
                alt={selectedDevice.name}
                class="rounded-lg w-full max-h-64 object-cover mb-4"
              />
            )}
            
            {selectedDevice.description && (
              <div class="mb-4">
                <h4 class="font-semibold mb-2">Description</h4>
                <p>{selectedDevice.description}</p>
              </div>
            )}
            
            {selectedDevice.components && selectedDevice.components.length > 0 && (
              <div class="mb-4">
                <h4 class="font-semibold mb-2">{t("cataloguePage.components_used")}</h4>
                <div class="flex flex-wrap gap-2">
                  {selectedDevice.components.map(comp => (
                    <div key={comp.id} class="badge badge-lg badge-outline gap-2">
                      <span>{comp.icon}</span>
                      <span>{comp.name}</span>
                      {comp.bus && <span class="text-xs opacity-60">({comp.bus})</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}
            
            {selectedDevice.yaml_content && (
              <div class="mb-4">
                <h4 class="font-semibold mb-2">{t("cataloguePage.yaml_configuration")}</h4>
                <pre class="bg-base-200 p-4 rounded-lg overflow-x-auto text-xs">
                  <code>{selectedDevice.yaml_content}</code>
                </pre>
              </div>
            )}
            
            <div class="modal-action flex gap-2">
              {selectedDevice.source_url && (
                <a
                  href={selectedDevice.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="btn btn-ghost gap-2"
                >
                  <span>📖</span>
                  Source
                </a>
              )}
              <button
                class="btn btn-primary gap-2"
                onClick={() => {
                  setShowWizard(true);
                  // Le wizard récupérera le device via query param
                  const url = new URL(window.location.href);
                  url.searchParams.set("template", selectedDevice.slug);
                  window.history.pushState({}, "", url);
                }}
              >
                <span>🚀</span>
                {t("cataloguePage.create_from_template")}
              </button>
              <button class="btn" onClick={handleCloseDetail}>
                {t("common.close")}
              </button>
            </div>
            
            <div class="mt-4 text-xs opacity-60">
              <p>
                {t("cataloguePage.license", { license: selectedDevice.license })} 
                <a
                  href="https://github.com/esphome/esphome-devices"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="link"
                >
                  {t("cataloguePage.esphome_devices_catalog")}
                </a>
              </p>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

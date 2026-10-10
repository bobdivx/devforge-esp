/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { ArrowLeft, ExternalLink, Copy, CheckCircle } from "lucide-preact";
import { apiJson } from "../lib/spaces";

interface DeviceDetail {
  id: string;
  slug: string;
  name: string;
  manufacturer: string;
  device_type: string;
  chip: string;
  image_url: string;
  yaml_content: string;
  source_url: string;
}

export function EsphomeDeviceDetail({ slug }: { slug: string }) {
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
        <p class="text-lg text-base-content/55">Appareil introuvable</p>
        <a href="/catalogue" class="btn btn-primary rounded-2xl">
          <ArrowLeft size={18} /> Retour au catalogue
        </a>
      </div>
    );
  }

  return (
    <div class="flex flex-col gap-6">
      <div class="flex items-center gap-3">
        <a href="/catalogue" class="btn btn-ghost btn-sm rounded-2xl">
          <ArrowLeft size={18} />
        </a>
        <h1 class="font-display text-3xl font-bold">{device.name}</h1>
      </div>

      <div class="grid gap-6 lg:grid-cols-2">
        {/* Image & Info */}
        <div class="surface flex flex-col gap-4 p-6">
          {device.image_url ? (
            <img
              src={device.image_url}
              alt={device.name}
              class="h-64 w-full rounded-xl object-contain"
            />
          ) : (
            <div class="flex h-64 items-center justify-center rounded-xl bg-base-200">
              <span class="text-base-content/25">Image non disponible</span>
            </div>
          )}
          
          <div class="flex flex-col gap-2">
            {device.manufacturer ? (
              <div>
                <span class="text-sm font-semibold text-base-content/65">Fabricant</span>
                <p class="font-medium">{device.manufacturer}</p>
              </div>
            ) : null}
            
            {device.chip ? (
              <div>
                <span class="text-sm font-semibold text-base-content/65">Puce</span>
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
            Source esphome-devices
          </a>
        </div>

        {/* YAML */}
        <div class="surface flex flex-col gap-4 p-6">
          <div class="flex items-center justify-between">
            <h2 class="font-display text-xl font-bold">Configuration YAML</h2>
            <button
              type="button"
              class="btn btn-ghost btn-sm rounded-2xl"
              onClick={copyYaml}
            >
              {copied ? (
                <>
                  <CheckCircle size={16} />
                  Copié
                </>
              ) : (
                <>
                  <Copy size={16} />
                  Copier
                </>
              )}
            </button>
          </div>

          {device.yaml_content ? (
            <pre class="overflow-x-auto rounded-xl bg-base-200 p-4 text-sm">
              <code>{device.yaml_content}</code>
            </pre>
          ) : (
            <p class="text-base-content/55">YAML non disponible pour cet appareil</p>
          )}
        </div>
      </div>

      {/* Actions */}
      <div class="surface flex flex-col gap-4 p-6">
        <h2 class="font-display text-xl font-bold">Utiliser ce modèle</h2>
        <p class="text-base-content/65">
          Prochaine étape : créer un appareil depuis ce modèle avec le YAML pré-rempli.
        </p>
        <button
          type="button"
          class="btn btn-primary w-fit rounded-2xl"
          disabled
        >
          Créer depuis ce modèle (prochainement)
        </button>
      </div>

      {/* GPL Notice */}
      <div class="rounded-2xl bg-base-200 p-4 text-sm text-base-content/65">
        Configuration issue de{" "}
        <a href={device.source_url} target="_blank" rel="noopener" class="link link-primary">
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

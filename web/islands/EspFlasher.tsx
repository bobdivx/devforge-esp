import { useEffect, useRef } from "preact/hooks";

interface Props {
  jobId: string;
  onClose: () => void;
  /** Confirmation manuelle de fin de flash (esp-web-tools ne renvoie pas d'événement fiable). */
  onDone?: () => void;
}

export default function EspFlasher({ jobId, onClose, onDone }: Props) {
  const webToolsRef = useRef<any>(null);

  useEffect(() => {
    // Charger esp-web-tools script
    if (!document.querySelector('script[src*="esp-web-tools"]')) {
      const script = document.createElement("script");
      script.src = "https://unpkg.com/esp-web-tools@10/dist/web/install-button.js?module";
      script.type = "module";
      document.head.appendChild(script);
    }
  }, []);

  const manifest = `/api/esphome/compile/${encodeURIComponent(jobId)}/manifest.json`;

  return (
    <div class="modal modal-open">
      <div class="modal-box max-w-2xl">
        <button class="btn btn-sm btn-circle btn-ghost absolute right-2 top-2" onClick={onClose}>
          ✕
        </button>

        <h3 class="font-bold text-2xl mb-4">⚡ Flash via Web Serial</h3>

        <div class="space-y-4">
          <div class="alert alert-info">
            <span>
              ℹ️ Connectez votre ESP32/ESP8266 via USB et cliquez sur "Connecter et flasher".
              Compatible Chrome/Edge uniquement.
            </span>
          </div>

          <div class="flex justify-center py-8">
            <esp-web-install-button
              ref={webToolsRef}
              manifest={manifest}
              class="btn btn-primary btn-lg"
            >
              <button slot="activate" class="btn btn-primary btn-lg gap-2">
                <span>🔌</span>
                Connecter et flasher
              </button>
            </esp-web-install-button>
          </div>

          <div class="divider">OU</div>

          <div class="space-y-2">
            <h4 class="font-semibold">📥 Téléchargement manuel</h4>
            <div class="flex gap-2">
              <a
                href={`/api/esphome/compile/${jobId}/firmware.bin`}
                download
                class="btn btn-sm btn-outline"
              >
                firmware.bin
              </a>
              <a
                href={`/api/esphome/compile/${jobId}/firmware.factory.bin`}
                download
                class="btn btn-sm btn-outline"
              >
                firmware.factory.bin (ESP32)
              </a>
            </div>
            <p class="text-xs opacity-70">
              Utilisez esptool.py, ESP Flash Tool ou Arduino IDE pour flasher manuellement.
            </p>
          </div>
        </div>

        <div class="modal-action">
          <button class="btn" onClick={onClose}>Fermer</button>
          {onDone ? (
            <button class="btn btn-primary" type="button" onClick={onDone}>
              Flash terminé
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

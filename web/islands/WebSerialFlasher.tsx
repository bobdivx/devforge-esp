/** @jsxImportSource preact */
import { useState } from "preact/hooks";
import { Usb, Download, AlertCircle, Check, Loader } from "lucide-preact";
import {
  isWebSerialSupported,
  flashESP32,
  type FlashProgress,
} from "../lib/web-serial-flasher";

export function WebSerialFlasher() {
  const [supported, setSupported] = useState(isWebSerialSupported());
  const [flashing, setFlashing] = useState(false);
  const [progress, setProgress] = useState<FlashProgress | null>(null);
  const [logs, setLogs] = useState<string[]>([]);

  async function handleFlash() {
    if (!supported) {
      alert("Web Serial API non supporté dans ce navigateur. Utilisez Chrome, Edge ou Opera.");
      return;
    }

    setFlashing(true);
    setLogs([]);
    setProgress(null);

    try {
      // Télécharger le firmware
      const response = await fetch("/firmware/dfesp-native-ld2451.bin");
      if (!response.ok) {
        throw new Error("Firmware non trouvé sur le serveur");
      }

      const firmwareBin = await response.arrayBuffer();
      setLogs((prev) => [...prev, `✓ Firmware chargé (${firmwareBin.byteLength} octets)`]);

      // Flasher
      await flashESP32(firmwareBin, {
        baudRate: 460800, // Plus rapide
        onProgress: (p) => {
          setProgress(p);
        },
        onLog: (msg) => {
          setLogs((prev) => [...prev.slice(-20), msg]); // Garder 20 dernières lignes
        },
      });

      setLogs((prev) => [...prev, "✓ Flash terminé avec succès !"]);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Erreur inconnue";
      setLogs((prev) => [...prev, `✗ Erreur : ${msg}`]);
      setProgress({ stage: "error", percent: 0, message: msg });
    } finally {
      setFlashing(false);
    }
  }

  if (!supported) {
    return (
      <div class="bg-yellow-50 border-2 border-yellow-400 rounded-xl p-6">
        <div class="flex items-center gap-3 mb-3">
          <AlertCircle class="w-6 h-6 text-yellow-600" />
          <h3 class="font-bold text-yellow-900">Web Serial non supporté</h3>
        </div>
        <p class="text-yellow-800 mb-4">
          Votre navigateur ne supporte pas l'API Web Serial nécessaire pour flasher l'ESP32 depuis le navigateur.
        </p>
        <p class="text-yellow-800 text-sm">
          Utilisez <strong>Chrome</strong>, <strong>Edge</strong> ou <strong>Opera</strong> pour cette fonctionnalité.
        </p>
      </div>
    );
  }

  return (
    <div class="bg-white rounded-xl shadow-lg p-6">
      <div class="flex items-center gap-3 mb-6">
        <Usb class="w-8 h-8 text-indigo-600" />
        <div>
          <h2 class="text-2xl font-bold text-gray-900">Flash ESP32 via USB</h2>
          <p class="text-gray-600">Firmware v2.1.0-ld2451 avec support radar</p>
        </div>
      </div>

      {/* Instructions */}
      <div class="bg-blue-50 border-2 border-blue-200 rounded-lg p-4 mb-6">
        <h3 class="font-bold text-blue-900 mb-2">📋 Instructions</h3>
        <ol class="text-blue-800 text-sm space-y-1 list-decimal list-inside">
          <li>Brancher l'ESP32 en USB sur votre PC</li>
          <li>Cliquer sur "Flasher maintenant"</li>
          <li>Sélectionner le port COM de l'ESP32 (ex: COM3)</li>
          <li>Attendre la fin du flash (environ 30 secondes)</li>
          <li>L'ESP32 redémarre automatiquement</li>
        </ol>
      </div>

      {/* Bouton Flash */}
      <button
        onClick={handleFlash}
        disabled={flashing}
        class={`w-full flex items-center justify-center gap-3 py-4 rounded-lg font-bold text-lg transition ${
          flashing
            ? "bg-gray-400 cursor-not-allowed"
            : "bg-indigo-600 hover:bg-indigo-700 text-white shadow-lg hover:shadow-xl"
        }`}
      >
        {flashing ? (
          <>
            <Loader class="w-6 h-6 animate-spin" />
            Flash en cours...
          </>
        ) : (
          <>
            <Download class="w-6 h-6" />
            Flasher maintenant
          </>
        )}
      </button>

      {/* Barre de progression */}
      {progress && (
        <div class="mt-6">
          <div class="flex items-center justify-between mb-2">
            <span class="text-sm font-medium text-gray-700">{progress.message}</span>
            <span class="text-sm font-bold text-indigo-600">{progress.percent}%</span>
          </div>
          <div class="w-full bg-gray-200 rounded-full h-3">
            <div
              class={`h-3 rounded-full transition-all duration-300 ${
                progress.stage === "error"
                  ? "bg-red-500"
                  : progress.stage === "done"
                  ? "bg-green-500"
                  : "bg-indigo-600"
              }`}
              style={{ width: `${progress.percent}%` }}
            ></div>
          </div>
        </div>
      )}

      {/* Logs */}
      {logs.length > 0 && (
        <div class="mt-6">
          <h3 class="font-bold text-gray-900 mb-2">Logs</h3>
          <div class="bg-gray-900 text-green-400 rounded-lg p-4 h-48 overflow-y-auto font-mono text-xs">
            {logs.map((log, i) => (
              <div key={i} class="mb-1">
                {log}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Succès */}
      {progress?.stage === "done" && (
        <div class="mt-6 bg-green-50 border-2 border-green-400 rounded-lg p-4">
          <div class="flex items-center gap-2 text-green-900 font-bold">
            <Check class="w-6 h-6" />
            Flash réussi !
          </div>
          <p class="text-green-800 mt-2 text-sm">
            Votre ESP32 a été flashé avec succès. Il redémarre automatiquement.
            Vous pouvez maintenant configurer le WiFi et tester le radar LD2451.
          </p>
        </div>
      )}
    </div>
  );
}

/** @jsxImportSource preact */
import { ArrowLeft, Sparkles, Check } from "lucide-preact";
import { useState } from "preact/hooks";
import {
  CAPABILITIES_MAP,
  COMPONENTS_CATALOG,
} from "../../lib/esp-components-catalog";
import { suggestBoard, autoAllocatePins } from "../../lib/esp-pinout-engine";
import { t } from "../../i18n";

interface Props {
  onBack: () => void;
}

const FUNCTIONS = [
  { id: "mesurer_temperature", name: t("common.measure_temperature"), icon: "🌡️", desc: "DHT22, DS18B20, BME280..." },
  { id: "mesurer_humidite", name: t("wizardByFunction.measure_humidity"), icon: "💧", desc: "DHT22, BME280, SCD40..." },
  { id: "mesurer_co2", name: t("wizardByFunction.measure_co2"), icon: "💨", desc: "SCD40, MH-Z19..." },
  { id: "detecter_presence", name: t("wizardByFunction.detect_presence"), icon: "👁️", desc: t("wizardByFunction.ld2450_radar_pir_hc_sr501") },
  { id: "detecter_mouvement", name: t("wizardByFunction.detect_motion"), icon: "🏃", desc: t("wizardByFunction.passive_infrared_sensor") },
  { id: "piloter_relais", name: t("wizardByFunction.drive_relay"), icon: "🔌", desc: t("wizardByFunction.high_power_off_control") },
  { id: "controler_lumiere", name: t("wizardByFunction.control_lights"), icon: "💡", desc: t("wizardByFunction.relay_rgb_led_dimmer") },
  { id: "afficher_info", name: t("wizardByFunction.show_information"), icon: "📺", desc: t("wizardByFunction.oled_screen_lcd") },
  { id: "lire_carte_rfid", name: t("wizardByFunction.read_rfid_cards"), icon: "💳", desc: t("wizardByFunction.rc522_module") },
  { id: "peser", name: t("wizardByFunction.weigh_scale"), icon: "⚖️", desc: t("wizardByFunction.hx711_sensor_load_cell") },
  { id: "positionner_servo", name: t("wizardByFunction.control_servo"), icon: "⚙️", desc: "Servo SG90, MG996..." },
];

export function WizardByFunction({ onBack }: Props) {
  const [selectedFunctions, setSelectedFunctions] = useState<string[]>([]);
  const [step, setStep] = useState<"choose" | "review">("choose");

  function handleToggleFunction(id: string) {
    if (selectedFunctions.includes(id)) {
      setSelectedFunctions((prev) => prev.filter((fid) => fid !== id));
    } else {
      setSelectedFunctions((prev) => [...prev, id]);
    }
  }

  function handleNext() {
    if (selectedFunctions.length > 0) {
      setStep("review");
    }
  }

  // Étape 1 : Choix des fonctionnalités
  if (step === "choose") {
    return (
      <div class="min-h-screen bg-gradient-to-br from-purple-50 to-pink-50 p-8">
        <div class="max-w-6xl mx-auto">
          <button
            onClick={onBack}
            class="flex items-center gap-2 text-gray-600 hover:text-gray-900 mb-6 transition"
          >
            <ArrowLeft class="w-5 h-5" />
            {t("common.back")}
          </button>

          <div class="text-center mb-12">
            <div class="inline-flex items-center gap-3 mb-4">
              <Sparkles class="w-8 h-8 text-purple-600 animate-pulse" />
              <h2 class="text-3xl font-bold text-gray-900">
                {t("wizardByFunction.what_do_you_want_do")}
              </h2>
              <Sparkles class="w-8 h-8 text-purple-600 animate-pulse" />
            </div>
            <p class="text-gray-600">
              {t("wizardByFunction.pick_one_more_functions_wizard")}
            </p>
          </div>

          {/* Grille de fonctions */}
          <div class="grid md:grid-cols-2 lg:grid-cols-3 gap-4 mb-8">
            {FUNCTIONS.map((func) => {
              const isSelected = selectedFunctions.includes(func.id);
              return (
                <button
                  key={func.id}
                  onClick={() => handleToggleFunction(func.id)}
                  class={`bg-white rounded-xl p-6 shadow hover:shadow-xl transition-all text-left border-2 ${
                    isSelected
                      ? "border-purple-500 ring-2 ring-purple-200 scale-105"
                      : "border-transparent"
                  }`}
                >
                  <div class="text-5xl mb-3">{func.icon}</div>
                  <h3 class="font-bold text-gray-900 mb-2">{func.name}</h3>
                  <p class="text-sm text-gray-600">{func.desc}</p>
                  {isSelected && (
                    <div class="mt-3 flex items-center gap-1 text-purple-600 font-semibold">
                      <Check class="w-5 h-5" />
                      {t("common.selected")}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {/* Bouton suivant */}
          {selectedFunctions.length > 0 && (
            <div class="flex justify-center">
              <button
                onClick={handleNext}
                class="flex items-center gap-2 bg-purple-600 text-white px-8 py-4 rounded-xl hover:bg-purple-700 transition font-bold text-lg shadow-lg hover:shadow-xl"
              >
                <Sparkles class="w-6 h-6" />
                {t("wizardByFunction.generate_my_project", { length: selectedFunctions.length })}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Étape 2 : Révision et suggestions
  // Récupérer tous les composants nécessaires
  const allComponentIds = new Set<string>();
  for (const funcId of selectedFunctions) {
    const components = CAPABILITIES_MAP[funcId] || [];
    components.forEach((cid) => allComponentIds.add(cid));
  }

  const componentIds = Array.from(allComponentIds);
  const suggestedBoard = suggestBoard(componentIds);
  const pinout = autoAllocatePins(componentIds, suggestedBoard);

  return (
    <div class="min-h-screen bg-gradient-to-br from-purple-50 to-pink-50 p-8">
      <div class="max-w-5xl mx-auto">
        <button
          onClick={() => setStep("choose")}
          class="flex items-center gap-2 text-gray-600 hover:text-gray-900 mb-6 transition"
        >
          <ArrowLeft class="w-5 h-5" />
          {t("common.back")}
        </button>

        <div class="bg-white rounded-2xl shadow-xl p-8 mb-8">
          <div class="flex items-center gap-3 mb-6">
            <Sparkles class="w-8 h-8 text-purple-600" />
            <h2 class="text-3xl font-bold text-gray-900">
              {t("wizardByFunction.your_project_ready")}
            </h2>
          </div>

          {/* Fonctions sélectionnées */}
          <div class="mb-6">
            <h3 class="font-bold text-gray-900 mb-3">{t("wizardByFunction.functions")}</h3>
            <div class="flex flex-wrap gap-2">
              {selectedFunctions.map((fid) => {
                const func = FUNCTIONS.find((f) => f.id === fid);
                return (
                  <span
                    key={fid}
                    class="bg-purple-100 text-purple-900 px-4 py-2 rounded-lg font-medium"
                  >
                    {func?.icon} {func?.name}
                  </span>
                );
              })}
            </div>
          </div>

          {/* Carte suggérée */}
          <div class="mb-6">
            <h3 class="font-bold text-gray-900 mb-3">{t("common.recommended_board")}</h3>
            <div class="bg-indigo-100 text-indigo-900 px-6 py-4 rounded-lg font-bold text-xl">
              {suggestedBoard === "esp32" ? "🚀 ESP32" : "💡 ESP8266"}
            </div>
          </div>

          {/* Composants */}
          <div class="mb-6">
            <h3 class="font-bold text-gray-900 mb-3">{t("wizardByFunction.required_components")}</h3>
            <div class="grid md:grid-cols-2 gap-3">
              {componentIds.map((cid) => {
                const comp = COMPONENTS_CATALOG.find((c) => c.id === cid);
                return (
                  <div
                    key={cid}
                    class="bg-gray-50 rounded-lg p-4 flex items-center gap-3"
                  >
                    <span class="text-3xl">{comp?.icon}</span>
                    <div>
                      <div class="font-bold text-gray-900">{comp?.name}</div>
                      <div class="text-sm text-gray-600">{comp?.description}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Câblage */}
          {pinout.valid && (
            <div class="mb-6">
              <h3 class="font-bold text-gray-900 mb-3">{t("wizardByFunction.automatic_wiring")}</h3>
              {pinout.assignments.map((assignment) => (
                <div
                  key={assignment.componentId}
                  class="bg-green-50 rounded-lg p-4 mb-3"
                >
                  <div class="font-bold text-gray-900 mb-2">
                    {assignment.componentName}
                  </div>
                  <div class="flex flex-wrap gap-2">
                    {Object.entries(assignment.pins).map(([name, pin]) => (
                      <span
                        key={name}
                        class="bg-green-600 text-white px-3 py-1 rounded text-sm font-mono"
                      >
                        {name.toUpperCase()} → GPIO{pin}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Warnings */}
          {pinout.warnings.length > 0 && (
            <div class="mb-6 bg-yellow-50 border-2 border-yellow-400 rounded-lg p-4">
              <h4 class="font-bold text-yellow-900 mb-2">{t("wizardByFunction.warnings")}</h4>
              {pinout.warnings.map((warning, i) => (
                <div key={i} class="text-yellow-800 text-sm">
                  • {warning}
                </div>
              ))}
            </div>
          )}

          {/* Actions */}
          <div class="flex gap-4">
            <button class="flex-1 bg-purple-600 text-white py-4 rounded-lg hover:bg-purple-700 transition font-bold">
              {t("common.generate_yaml")}
            </button>
            <button class="flex-1 bg-pink-600 text-white py-4 rounded-lg hover:bg-pink-700 transition font-bold">
              {t("wizardByFunction.order_parts")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

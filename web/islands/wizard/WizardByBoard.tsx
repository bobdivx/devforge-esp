/** @jsxImportSource preact */
import { ArrowLeft, Plus, Trash2, Check, AlertTriangle, Zap } from "lucide-preact";
import { useState, useEffect } from "preact/hooks";
import {
  COMPONENTS_CATALOG,
  type ComponentTemplate,
} from "../../lib/esp-components-catalog";
import {
  autoAllocatePins,
  detectConflicts,
  type PinoutSuggestion,
} from "../../lib/esp-pinout-engine";
import { t } from "../../i18n";

interface Props {
  onBack: () => void;
}

type BoardType = "esp32" | "esp8266";

const BOARDS = [
  { id: "esp32" as const, name: "ESP32", desc: t("wizardByBoard.38_pins_wifi_bt_powerful"), icon: "🚀" },
  { id: "esp8266" as const, name: "ESP8266", desc: t("wizardByBoard.nodemcu_wifi_budget_friendly"), icon: "💡" },
];

export function WizardByBoard({ onBack }: Props) {
  const [step, setStep] = useState<"board" | "components" | "review">("board");
  const [selectedBoard, setSelectedBoard] = useState<BoardType | null>(null);
  const [selectedComponents, setSelectedComponents] = useState<string[]>([]);
  const [pinout, setPinout] = useState<PinoutSuggestion | null>(null);

  // Recalculer le pinout à chaque changement
  useEffect(() => {
    if (selectedBoard && selectedComponents.length > 0) {
      const result = autoAllocatePins(selectedComponents, selectedBoard);
      setPinout(result);
    } else {
      setPinout(null);
    }
  }, [selectedBoard, selectedComponents]);

  // Étape 1 : Choix de la carte
  if (step === "board") {
    return (
      <div class="min-h-screen bg-gradient-to-br from-indigo-50 to-purple-50 p-8">
        <div class="max-w-4xl mx-auto">
          <button
            onClick={onBack}
            class="flex items-center gap-2 text-gray-600 hover:text-gray-900 mb-6 transition"
          >
            <ArrowLeft class="w-5 h-5" />
            {t("common.back")}
          </button>

          <h2 class="text-3xl font-bold text-gray-900 mb-8">
            {t("wizardByBoard.1_choose_your_esp_board")}
          </h2>

          <div class="grid md:grid-cols-2 gap-6">
            {BOARDS.map((board) => (
              <button
                key={board.id}
                onClick={() => {
                  setSelectedBoard(board.id);
                  setStep("components");
                }}
                class="bg-white rounded-xl p-8 shadow-lg hover:shadow-2xl transition-all duration-300 hover:-translate-y-1 text-left border-2 border-transparent hover:border-indigo-400"
              >
                <div class="text-6xl mb-4">{board.icon}</div>
                <h3 class="text-2xl font-bold text-gray-900 mb-2">
                  {board.name}
                </h3>
                <p class="text-gray-600">{board.desc}</p>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Étape 2 : Choix des composants
  if (step === "components") {
    const compatibleComponents = COMPONENTS_CATALOG.filter((c) =>
      c.boards.includes(selectedBoard!),
    );

    const categories = Array.from(
      new Set(compatibleComponents.map((c) => c.category)),
    );

    return (
      <div class="min-h-screen bg-gradient-to-br from-indigo-50 to-purple-50 p-8">
        <div class="max-w-6xl mx-auto">
          <button
            onClick={() => setStep("board")}
            class="flex items-center gap-2 text-gray-600 hover:text-gray-900 mb-6 transition"
          >
            <ArrowLeft class="w-5 h-5" />
            {t("common.back")}
          </button>

          <div class="flex items-center justify-between mb-8">
            <div>
              <h2 class="text-3xl font-bold text-gray-900">
                {t("wizardByBoard.2_add_components")}
              </h2>
              <p class="text-gray-600 mt-2">
                {t("wizardByBoard.selected_board")} <strong>{selectedBoard?.toUpperCase()}</strong>
              </p>
            </div>
            
            {selectedComponents.length > 0 && (
              <button
                onClick={() => setStep("review")}
                class="flex items-center gap-2 bg-indigo-600 text-white px-6 py-3 rounded-lg hover:bg-indigo-700 transition font-semibold"
              >
                <Check class="w-5 h-5" />
                {t("wizardByBoard.confirm", { length: selectedComponents.length })}
              </button>
            )}
          </div>

          {/* Composants sélectionnés */}
          {selectedComponents.length > 0 && (
            <div class="bg-white rounded-xl p-6 shadow-md mb-6">
              <h3 class="font-bold text-gray-900 mb-4 flex items-center gap-2">
                <Zap class="w-5 h-5 text-yellow-500" />
                {t("common.selection", { length: selectedComponents.length })}
              </h3>
              <div class="flex flex-wrap gap-2">
                {selectedComponents.map((id) => {
                  const comp = COMPONENTS_CATALOG.find((c) => c.id === id);
                  return (
                    <div
                      key={id}
                      class="flex items-center gap-2 bg-indigo-100 text-indigo-900 px-4 py-2 rounded-lg"
                    >
                      <span>{comp?.icon}</span>
                      <span class="font-medium">{comp?.name}</span>
                      <button
                        onClick={() =>
                          setSelectedComponents((prev) =>
                            prev.filter((cid) => cid !== id),
                          )
                        }
                        class="ml-2 text-red-600 hover:text-red-800"
                      >
                        <Trash2 class="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Catalogue par catégorie */}
          {categories.map((category) => {
            const items = compatibleComponents.filter(
              (c) => c.category === category,
            );
            return (
              <div key={category} class="mb-8">
                <h3 class="text-xl font-bold text-gray-900 mb-4 capitalize">
                  {category === "sensor" && "📊 Capteurs"}
                  {category === "actuator" && "⚙️ Actionneurs"}
                  {category === "display" && "📺 Affichages"}
                  {category === "communication" && "📡 Communication"}
                  {category === "power" && "🔋 Alimentation"}
                </h3>
                <div class="grid md:grid-cols-3 lg:grid-cols-4 gap-4">
                  {items.map((comp) => {
                    const isSelected = selectedComponents.includes(comp.id);
                    return (
                      <button
                        key={comp.id}
                        onClick={() => {
                          if (isSelected) {
                            setSelectedComponents((prev) =>
                              prev.filter((id) => id !== comp.id),
                            );
                          } else {
                            setSelectedComponents((prev) => [...prev, comp.id]);
                          }
                        }}
                        class={`bg-white rounded-xl p-4 shadow hover:shadow-lg transition-all text-left border-2 ${
                          isSelected
                            ? "border-indigo-500 ring-2 ring-indigo-200"
                            : "border-transparent"
                        }`}
                      >
                        <div class="text-3xl mb-2">{comp.icon}</div>
                        <h4 class="font-bold text-gray-900 text-sm mb-1">
                          {comp.name}
                        </h4>
                        <p class="text-xs text-gray-600 line-clamp-2">
                          {comp.description}
                        </p>
                        {isSelected && (
                          <div class="mt-2 flex items-center gap-1 text-indigo-600 text-xs font-semibold">
                            <Check class="w-4 h-4" />
                            {t("wizardByBoard.added")}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // Étape 3 : Révision et pinout
  return (
    <div class="min-h-screen bg-gradient-to-br from-indigo-50 to-purple-50 p-8">
      <div class="max-w-5xl mx-auto">
        <button
          onClick={() => setStep("components")}
          class="flex items-center gap-2 text-gray-600 hover:text-gray-900 mb-6 transition"
        >
          <ArrowLeft class="w-5 h-5" />
          {t("common.back")}
        </button>

        <h2 class="text-3xl font-bold text-gray-900 mb-8">
          {t("wizardByBoard.3_automatic_wiring")}
        </h2>

        {pinout && (
          <>
            {/* Conflits */}
            {pinout.conflicts.length > 0 && (
              <div class="bg-red-50 border-2 border-red-400 rounded-xl p-6 mb-6">
                <div class="flex items-center gap-2 text-red-900 font-bold mb-4">
                  <AlertTriangle class="w-6 h-6" />
                  {t("wizardByBoard.conflicts_detected")}
                </div>
                {pinout.conflicts.map((conflict, i) => (
                  <div key={i} class="text-red-800 mb-2">
                    • {conflict.reason}
                  </div>
                ))}
              </div>
            )}

            {/* Avertissements */}
            {pinout.warnings.length > 0 && (
              <div class="bg-yellow-50 border-2 border-yellow-400 rounded-xl p-6 mb-6">
                <div class="flex items-center gap-2 text-yellow-900 font-bold mb-4">
                  <AlertTriangle class="w-6 h-6" />
                  {t("wizardByBoard.warnings")}
                </div>
                {pinout.warnings.map((warning, i) => (
                  <div key={i} class="text-yellow-800 mb-2">
                    • {warning}
                  </div>
                ))}
              </div>
            )}

            {/* Pinout */}
            {pinout.valid && (
              <div class="bg-green-50 border-2 border-green-400 rounded-xl p-6 mb-6">
                <div class="flex items-center gap-2 text-green-900 font-bold mb-4">
                  <Check class="w-6 h-6" />
                  {t("wizardByBoard.wiring_valid")}
                </div>
                {pinout.assignments.map((assignment) => (
                  <div
                    key={assignment.componentId}
                    class="bg-white rounded-lg p-4 mb-3"
                  >
                    <div class="font-bold text-gray-900 mb-2">
                      {assignment.componentName}
                    </div>
                    <div class="flex flex-wrap gap-2">
                      {Object.entries(assignment.pins).map(([name, pin]) => (
                        <span
                          key={name}
                          class="bg-indigo-100 text-indigo-900 px-3 py-1 rounded text-sm font-mono"
                        >
                          {name.toUpperCase()} → GPIO{pin}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Actions */}
            <div class="flex gap-4">
              <button class="flex-1 bg-indigo-600 text-white py-4 rounded-lg hover:bg-indigo-700 transition font-bold text-lg">
                {t("common.generate_yaml")}
              </button>
              <button class="flex-1 bg-purple-600 text-white py-4 rounded-lg hover:bg-purple-700 transition font-bold text-lg">
                {t("common.download_firmware")}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

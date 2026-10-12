/** @jsxImportSource preact */
import { ArrowLeft, Search, Zap } from "lucide-preact";
import { useState } from "preact/hooks";
import {
  COMPONENTS_CATALOG,
  type ComponentTemplate,
} from "../../lib/esp-components-catalog";
import { suggestBoard, autoAllocatePins } from "../../lib/esp-pinout-engine";
import { t } from "../../i18n";

interface Props {
  onBack: () => void;
}

export function WizardByComponent({ onBack }: Props) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedComponent, setSelectedComponent] = useState<ComponentTemplate | null>(null);

  // Filtrer les composants
  const filteredComponents = COMPONENTS_CATALOG.filter((comp) => {
    const q = searchQuery.toLowerCase();
    return (
      comp.name.toLowerCase().includes(q) ||
      comp.description.toLowerCase().includes(q) ||
      comp.category.toLowerCase().includes(q) ||
      comp.capabilities.some((cap) => cap.toLowerCase().includes(q))
    );
  });

  // Grouper par catégorie
  const categories = Array.from(
    new Set(filteredComponents.map((c) => c.category)),
  );

  if (selectedComponent) {
    // Suggérer la carte et le câblage
    const suggestedBoard = suggestBoard([selectedComponent.id]);
    const pinout = autoAllocatePins([selectedComponent.id], suggestedBoard);

    return (
      <div class="min-h-screen bg-gradient-to-br from-pink-50 to-orange-50 p-8">
        <div class="max-w-4xl mx-auto">
          <button
            onClick={() => setSelectedComponent(null)}
            class="flex items-center gap-2 text-gray-600 hover:text-gray-900 mb-6 transition"
          >
            <ArrowLeft class="w-5 h-5" />
            {t("common.back")}
          </button>

          <div class="bg-white rounded-2xl shadow-xl p-8">
            <div class="flex items-start gap-6 mb-8">
              <div class="text-6xl">{selectedComponent.icon}</div>
              <div class="flex-1">
                <h2 class="text-3xl font-bold text-gray-900 mb-2">
                  {selectedComponent.name}
                </h2>
                <p class="text-gray-600 mb-4">
                  {selectedComponent.description}
                </p>
                <div class="flex flex-wrap gap-2">
                  {selectedComponent.capabilities.map((cap) => (
                    <span
                      key={cap}
                      class="bg-pink-100 text-pink-900 px-3 py-1 rounded-lg text-sm"
                    >
                      {cap}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Carte recommandée */}
            <div class="mb-6">
              <h3 class="font-bold text-gray-900 mb-3">{t("common.recommended_board")}</h3>
              <div class="bg-indigo-100 text-indigo-900 px-6 py-4 rounded-lg font-bold text-xl">
                {suggestedBoard === "esp32" ? "🚀 ESP32" : "💡 ESP8266"}
              </div>
              <p class="text-sm text-gray-600 mt-2">
                {t("wizardByComponent.compatible", { p0: selectedComponent.boards.map((b) => b.toUpperCase()).join(", ") })}
              </p>
            </div>

            {/* Spécifications */}
            <div class="grid md:grid-cols-2 gap-4 mb-6">
              <div class="bg-gray-50 rounded-lg p-4">
                <div class="text-sm text-gray-600">{t("wizardByComponent.protocol")}</div>
                <div class="font-bold text-gray-900">
                  {selectedComponent.protocol?.toUpperCase() || "Digital"}
                </div>
              </div>
              <div class="bg-gray-50 rounded-lg p-4">
                <div class="text-sm text-gray-600">{t("wizardByComponent.voltage")}</div>
                <div class="font-bold text-gray-900">
                  {selectedComponent.voltage}
                </div>
              </div>
              <div class="bg-gray-50 rounded-lg p-4">
                <div class="text-sm text-gray-600">{t("wizardByComponent.power_draw")}</div>
                <div class="font-bold text-gray-900">
                  {selectedComponent.currentMa} mA
                </div>
              </div>
              <div class="bg-gray-50 rounded-lg p-4">
                <div class="text-sm text-gray-600">{t("wizardByComponent.required_pins")}</div>
                <div class="font-bold text-gray-900">
                  {selectedComponent.pins.count} × {selectedComponent.pins.type}
                </div>
              </div>
            </div>

            {/* Câblage */}
            {pinout.valid && pinout.assignments.length > 0 && (
              <div class="mb-6">
                <h3 class="font-bold text-gray-900 mb-3 flex items-center gap-2">
                  <Zap class="w-5 h-5 text-yellow-500" />
                  {t("wizardByComponent.automatic_wiring")}
                </h3>
                {pinout.assignments.map((assignment) => (
                  <div
                    key={assignment.componentId}
                    class="bg-green-50 border-2 border-green-400 rounded-lg p-4"
                  >
                    <div class="flex flex-wrap gap-2">
                      {Object.entries(assignment.pins).map(([name, pin]) => (
                        <span
                          key={name}
                          class="bg-green-600 text-white px-4 py-2 rounded-lg text-sm font-mono font-bold"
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
                <h4 class="font-bold text-yellow-900 mb-2">{t("wizardByComponent.recommendations")}</h4>
                {pinout.warnings.map((warning, i) => (
                  <div key={i} class="text-yellow-800 text-sm">
                    • {warning}
                  </div>
                ))}
              </div>
            )}

            {/* Code YAML */}
            {selectedComponent.yamlTemplate && (
              <div class="mb-6">
                <h3 class="font-bold text-gray-900 mb-3">{t("wizardByComponent.esphome_code")}</h3>
                <pre class="bg-gray-900 text-green-400 p-4 rounded-lg text-sm overflow-x-auto font-mono">
                  {selectedComponent.yamlTemplate.trim()}
                </pre>
              </div>
            )}

            {/* Actions */}
            <div class="flex gap-4">
              <button class="flex-1 bg-pink-600 text-white py-4 rounded-lg hover:bg-pink-700 transition font-bold">
                {t("wizardByComponent.add_project")}
              </button>
              <button class="flex-1 bg-orange-600 text-white py-4 rounded-lg hover:bg-orange-700 transition font-bold">
                {t("wizardByComponent.download_diagram")}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Étape 1 : Recherche de composant
  return (
    <div class="min-h-screen bg-gradient-to-br from-pink-50 to-orange-50 p-8">
      <div class="max-w-6xl mx-auto">
        <button
          onClick={onBack}
          class="flex items-center gap-2 text-gray-600 hover:text-gray-900 mb-6 transition"
        >
          <ArrowLeft class="w-5 h-5" />
          {t("common.back")}
        </button>

        <div class="text-center mb-8">
          <h2 class="text-3xl font-bold text-gray-900 mb-4">
            {t("wizardByComponent.which_component_do_you_have")}
          </h2>
          <p class="text-gray-600">
            {t("wizardByComponent.search_by_name_type_feature")}
          </p>
        </div>

        {/* Barre de recherche */}
        <div class="relative mb-8 max-w-2xl mx-auto">
          <Search class="absolute left-4 top-1/2 -translate-y-1/2 w-6 h-6 text-gray-400" />
          <input
            type="text"
            value={searchQuery}
            onInput={(e) => setSearchQuery(e.currentTarget.value)}
            placeholder={t("wizardByComponent.dht22_bme280_relay_temperature")}
            class="w-full pl-14 pr-6 py-4 rounded-xl border-2 border-gray-300 focus:border-pink-500 focus:ring-4 focus:ring-pink-200 transition text-lg"
          />
        </div>

        {/* Catalogue */}
        {categories.map((category) => {
          const items = filteredComponents.filter((c) => c.category === category);
          if (items.length === 0) return null;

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
                {items.map((comp) => (
                  <button
                    key={comp.id}
                    onClick={() => setSelectedComponent(comp)}
                    class="bg-white rounded-xl p-6 shadow hover:shadow-xl transition-all hover:-translate-y-1 text-left border-2 border-transparent hover:border-pink-400"
                  >
                    <div class="text-4xl mb-3">{comp.icon}</div>
                    <h4 class="font-bold text-gray-900 mb-2">{comp.name}</h4>
                    <p class="text-sm text-gray-600 line-clamp-2">
                      {comp.description}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          );
        })}

        {filteredComponents.length === 0 && searchQuery && (
          <div class="text-center text-gray-500 mt-12">
            <p class="text-xl">{t("wizardByComponent.no_component_found", { searchQuery })}</p>
            <p class="mt-2">{t("wizardByComponent.try_another_search_term")}</p>
          </div>
        )}
      </div>
    </div>
  );
}

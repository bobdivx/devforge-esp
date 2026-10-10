/** @jsxImportSource preact */
import { Sparkles, Cpu, Lightbulb, Package } from "lucide-preact";
import { useState } from "preact/hooks";
import { WizardByBoard } from "./wizard/WizardByBoard";
import { WizardByFunction } from "./wizard/WizardByFunction";
import { WizardByComponent } from "./wizard/WizardByComponent";

type WizardMode = "choose" | "board" | "function" | "component";

/**
 * Point d'entrée principal : 3 modes de création
 */
export function CreationWizard() {
  const [mode, setMode] = useState<WizardMode>("choose");

  if (mode === "board") {
    return <WizardByBoard onBack={() => setMode("choose")} />;
  }

  if (mode === "function") {
    return <WizardByFunction onBack={() => setMode("choose")} />;
  }

  if (mode === "component") {
    return <WizardByComponent onBack={() => setMode("choose")} />;
  }

  return (
    <div class="min-h-screen bg-gradient-to-br from-indigo-50 via-purple-50 to-pink-50 p-8">
      <div class="max-w-5xl mx-auto">
        {/* En-tête */}
        <div class="text-center mb-12 animate-fade-in">
          <div class="inline-flex items-center gap-3 mb-4">
            <Sparkles class="w-10 h-10 text-purple-600 animate-pulse" />
            <h1 class="text-4xl font-bold text-gray-900">
              Créer mon ESP
            </h1>
            <Sparkles class="w-10 h-10 text-purple-600 animate-pulse" />
          </div>
          <p class="text-xl text-gray-600">
            Choisissez votre point de départ
          </p>
        </div>

        {/* 3 Cartes d'entrée */}
        <div class="grid md:grid-cols-3 gap-6">
          {/* Mode A : Par Carte */}
          <button
            onClick={() => setMode("board")}
            class="group relative bg-white rounded-2xl p-8 shadow-lg hover:shadow-2xl transition-all duration-300 hover:-translate-y-2 border-2 border-transparent hover:border-indigo-400"
          >
            <div class="absolute top-4 right-4 text-4xl animate-bounce-slow">
              🎯
            </div>
            
            <div class="mb-6">
              <Cpu class="w-16 h-16 text-indigo-600 mx-auto group-hover:scale-110 transition-transform" />
            </div>
            
            <h3 class="text-2xl font-bold text-gray-900 mb-3">
              Par Carte
            </h3>
            
            <p class="text-gray-600 mb-4">
              Je choisis d'abord ma carte ESP, puis j'ajoute des composants
            </p>
            
            <div class="text-sm text-indigo-600 font-semibold">
              ESP32, ESP8266... →
            </div>
          </button>

          {/* Mode B : Par Fonctionnalité */}
          <button
            onClick={() => setMode("function")}
            class="group relative bg-white rounded-2xl p-8 shadow-lg hover:shadow-2xl transition-all duration-300 hover:-translate-y-2 border-2 border-transparent hover:border-purple-400"
          >
            <div class="absolute top-4 right-4 text-4xl animate-bounce-slow" style={{ animationDelay: "0.1s" }}>
              ✨
            </div>
            
            <div class="mb-6">
              <Lightbulb class="w-16 h-16 text-purple-600 mx-auto group-hover:scale-110 transition-transform" />
            </div>
            
            <h3 class="text-2xl font-bold text-gray-900 mb-3">
              Par Fonction
            </h3>
            
            <p class="text-gray-600 mb-4">
              Je décris ce que je veux faire, l'assistant suggère tout
            </p>
            
            <div class="text-sm text-purple-600 font-semibold">
              Mesurer, Détecter, Piloter... →
            </div>
          </button>

          {/* Mode C : Par Composant */}
          <button
            onClick={() => setMode("component")}
            class="group relative bg-white rounded-2xl p-8 shadow-lg hover:shadow-2xl transition-all duration-300 hover:-translate-y-2 border-2 border-transparent hover:border-pink-400"
          >
            <div class="absolute top-4 right-4 text-4xl animate-bounce-slow" style={{ animationDelay: "0.2s" }}>
              🎁
            </div>
            
            <div class="mb-6">
              <Package class="w-16 h-16 text-pink-600 mx-auto group-hover:scale-110 transition-transform" />
            </div>
            
            <h3 class="text-2xl font-bold text-gray-900 mb-3">
              Par Composant
            </h3>
            
            <p class="text-gray-600 mb-4">
              J'ai un composant, l'assistant trouve la carte et le câblage
            </p>
            
            <div class="text-sm text-pink-600 font-semibold">
              DHT22, BME280, Relais... →
            </div>
          </button>
        </div>

        {/* Pied de page */}
        <div class="text-center mt-12 text-gray-500 text-sm">
          <p>🚀 Pas besoin de coder : tout est généré automatiquement</p>
        </div>
      </div>
    </div>
  );
}

import { EsphomeComponentPicker } from "./EsphomeComponentPicker";

/** Catalogue des composants : référentiel ESPHome officiel (les fiches DevForge en surcouche ★). */
export function ComponentsCatalog() {
  return (
    <div>
      <CatalogueTabs active="composants" />
      <div class="mb-6">
        <h1 class="font-display text-3xl font-bold">Composants ESPHome</h1>
        <p class="mt-2 text-base-content/65">
          Tous les capteurs, actionneurs et bus pris en charge par ESPHome, avec leurs broches et leur bus. Les fiches
          marquées ★ ont une silhouette et des conseils DevForge. Ajoutez-les à un appareil depuis l’assistant ou l’onglet YAML de sa fiche.
        </p>
      </div>
      <EsphomeComponentPicker browse title="Référentiel" pageSize={48} />
    </div>
  );
}

export function CatalogueTabs({ active }: { active: "appareils" | "composants" }) {
  return (
    <nav class="mb-5 flex gap-2" aria-label="Catalogue">
      <a class={`btn btn-sm rounded-full ${active === "appareils" ? "btn-primary" : "btn-ghost border border-base-300"}`} href="/catalogue/">
        Appareils du commerce
      </a>
      <a class={`btn btn-sm rounded-full ${active === "composants" ? "btn-primary" : "btn-ghost border border-base-300"}`} href="/catalogue/composants/">
        Composants
      </a>
    </nav>
  );
}

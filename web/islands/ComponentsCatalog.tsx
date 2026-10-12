import { EsphomeComponentPicker } from "./EsphomeComponentPicker";
import { t } from "../i18n";

/** Catalogue des composants : référentiel ESPHome officiel (les fiches DevForge en surcouche ★). */
export function ComponentsCatalog() {
  return (
    <div>
      <CatalogueTabs active="composants" />
      <div class="mb-6">
        <h1 class="font-display text-3xl font-bold">{t("componentsCatalog.esphome_components")}</h1>
        <p class="mt-2 text-base-content/65">
          {t("componentsCatalog.every_sensor_actuator_bus_esphome")}
        </p>
      </div>
      <EsphomeComponentPicker browse title={t("componentsCatalog.reference")} pageSize={48} />
    </div>
  );
}

export function CatalogueTabs({ active }: { active: "appareils" | "composants" }) {
  return (
    <nav class="mb-5 flex gap-2" aria-label={t("common.catalog")}>
      <a class={`btn btn-sm rounded-full ${active === "appareils" ? "btn-primary" : "btn-ghost border border-base-300"}`} href="/catalogue/">
        {t("componentsCatalog.off_shelf_devices")}
      </a>
      <a class={`btn btn-sm rounded-full ${active === "composants" ? "btn-primary" : "btn-ghost border border-base-300"}`} href="/catalogue/composants/">
        {t("common.components")}
      </a>
    </nav>
  );
}

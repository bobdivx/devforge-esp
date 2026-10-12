/**
 * Pages Astro : le HTML statique est rendu en français au build ; au chargement, on remplace
 * les éléments marqués par la langue active.
 *   data-i18n="clé"                     → textContent
 *   data-i18n-attr="attr:clé;attr2:clé" → attributs (placeholder, aria-label, content…)
 *   <title data-i18n-title="clé">       → document.title (« Titre · DevForgeESP »)
 */
import { DEFAULT_LOCALE, getLocale, t, type MessageKey } from "./index";

export function applyDomTranslations(root: ParentNode = document): void {
  const html = document.documentElement;
  const locale = getLocale();
  html.lang = locale;
  if (locale !== DEFAULT_LOCALE) {
    root.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
      const key = el.dataset.i18n as MessageKey | undefined;
      if (key) el.textContent = t(key);
    });
    root.querySelectorAll<HTMLElement>("[data-i18n-attr]").forEach((el) => {
      for (const pair of String(el.dataset.i18nAttr || "").split(";")) {
        const [attr, key] = pair.split(":");
        if (attr && key) el.setAttribute(attr.trim(), t(key.trim() as MessageKey));
      }
    });
    const titleKey = document.querySelector<HTMLElement>("title[data-i18n-title]")?.dataset.i18nTitle as MessageKey | undefined;
    if (titleKey) document.title = `${t(titleKey)} · DevForgeESP`;
  }
  html.classList.remove("i18n-pending");
}

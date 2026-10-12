/** @jsxImportSource preact */
import { getLocale, setLocale, t, type Locale } from "../i18n";

const OPTIONS: { locale: Locale; short: string; labelKey: "layout.lang_fr" | "layout.lang_en" }[] = [
  { locale: "fr", short: "FR", labelKey: "layout.lang_fr" },
  { locale: "en", short: "EN", labelKey: "layout.lang_en" },
];

/** Sélecteur FR / EN discret : mémorisé dans localStorage, la page se recharge dans la langue choisie. */
export function LangSwitch({ class: className = "" }: { class?: string }) {
  const active = getLocale();
  return (
    <div class={`lang-switch ${className}`} role="group" aria-label={t("layout.language")}>
      {OPTIONS.map((option) => {
        const on = option.locale === active;
        return (
          <button
            key={option.locale}
            type="button"
            class={`lang-switch__btn ${on ? "is-active" : ""}`}
            aria-pressed={on}
            lang={option.locale}
            title={t(option.labelKey)}
            onClick={() => setLocale(option.locale)}
          >
            {option.short}
          </button>
        );
      })}
    </div>
  );
}

/** Langage visuel de la vitrine appliqué à l'app : titre avec un mot en gras, révélations au défilement. */

/** Met le dernier mot du titre de page en gras (« Mes <strong>appareils</strong> »). Réappliqué après traduction. */
export function emphasizeTitle(el: HTMLElement): void {
  if (el.querySelector("strong")) return;
  const text = (el.textContent ?? "").trim();
  if (!text) return;
  const i = text.lastIndexOf(" ");
  el.textContent = "";
  if (i > 0) el.append(document.createTextNode(text.slice(0, i + 1)));
  const strong = document.createElement("strong");
  strong.textContent = i > 0 ? text.slice(i + 1) : text;
  el.append(strong);
}

const REVEAL_SELECTOR = ".app-shell .page-header, .app-shell main .tile-grid > *, .app-shell main > section, .app-shell main > .surface";
const REVEAL_WINDOW_MS = 1800; // seuls les éléments présents au chargement sont animés (rien ne « clignote » ensuite)

export function initUiMotion(): void {
  const root = document.documentElement;
  for (const el of document.querySelectorAll<HTMLElement>(".page-title")) {
    emphasizeTitle(el);
    new MutationObserver(() => emphasizeTitle(el)).observe(el, { childList: true, characterData: true, subtree: true });
  }
  if (!("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  root.classList.add("df-js");
  const started = performance.now();
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add("is-in");
        io.unobserve(e.target);
      }
    },
    { rootMargin: "0px 0px -6% 0px", threshold: 0.05 },
  );
  const seen = new WeakSet<Element>();
  const scan = () => {
    const groups = new Map<Element | null, number>();
    for (const el of document.querySelectorAll<HTMLElement>(REVEAL_SELECTOR)) {
      if (seen.has(el)) continue;
      seen.add(el);
      const n = groups.get(el.parentElement) ?? 0;
      groups.set(el.parentElement, n + 1);
      el.style.setProperty("--reveal-delay", `${Math.min(n, 8) * 45}ms`);
      el.classList.add("reveal");
      io.observe(el);
    }
  };
  scan();
  const main = document.querySelector(".app-shell main");
  if (main) {
    const mo = new MutationObserver(() => {
      if (performance.now() - started > REVEAL_WINDOW_MS) { mo.disconnect(); return; }
      scan();
    });
    mo.observe(main, { childList: true, subtree: true });
  }
  // Filet de sécurité : rien ne reste invisible.
  setTimeout(() => { for (const el of document.querySelectorAll(".reveal:not(.is-in)")) { const r = el.getBoundingClientRect(); if (r.top < innerHeight) el.classList.add("is-in"); } }, 2500);
}

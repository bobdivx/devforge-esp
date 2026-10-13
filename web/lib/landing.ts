/**
 * Vitrine : redirection des sessions ouvertes (/ → /accueil), apparitions au scroll
 * (IntersectionObserver), carte 3D qui suit le pointeur / le scroll, YAML tapé synchronisé
 * avec le câblage, jauge de compilation, étapes Home Assistant et dépannage.
 * prefers-reduced-motion : tout est affiché dans son état final, sans animation.
 */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function redirectIfSignedIn() {
  if (!document.querySelector('meta[name="dfesp-landing-redirect"]')) return;
  try {
    const [setup, session] = await Promise.all([
      fetch("/api/setup", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/session", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)),
    ]);
    if (setup?.needed) location.replace("/demarrage");
    else if (session?.user) location.replace("/accueil");
  } catch {
    /* hors ligne : la vitrine reste affichée */
  }
}

function onVisible(el: Element, run: () => void, threshold = 0.35) {
  const io = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        run();
      }
    },
    { threshold },
  );
  io.observe(el);
}

function countUp(el: HTMLElement, reduced: boolean) {
  const target = Number(el.dataset.count);
  if (!target || reduced) return;
  const t0 = performance.now();
  const step = (now: number) => {
    const k = Math.min(1, (now - t0) / 1200);
    el.textContent = String(Math.round(target * (1 - Math.pow(1 - k, 3))));
    if (k < 1) requestAnimationFrame(step);
  };
  el.textContent = "0";
  requestAnimationFrame(step);
}

async function typeYaml(root: HTMLElement, reduced: boolean) {
  const lines = [...root.querySelectorAll<HTMLElement>(".lp-line")];
  const wire = (id?: string) => id && root.querySelector(`[data-w="${id}"]`)?.classList.add("is-on");
  if (reduced) {
    lines.forEach((l) => (l.classList.add("is-typed"), wire(l.dataset.wire)));
    return;
  }
  for (;;) {
    for (const l of lines) {
      const full = l.textContent || "";
      l.textContent = "";
      l.classList.add("is-typed");
      for (let i = 1; i <= full.length; i++) {
        l.textContent = full.slice(0, i);
        await sleep(full.trim().length ? 22 : 0);
      }
      wire(l.dataset.wire);
      await sleep(90);
    }
    await sleep(3500);
    lines.forEach((l) => l.classList.remove("is-typed"));
    root.querySelectorAll("[data-w]").forEach((w) => w.classList.remove("is-on"));
    await sleep(400);
  }
}

async function runGauge(root: HTMLElement, reduced: boolean) {
  const fg = root.querySelector<SVGCircleElement>(".lp-gauge__fg");
  const n = root.querySelector<HTMLElement>("[data-gauge-n]");
  const steps = [...root.querySelectorAll<HTMLElement>("[data-step]")];
  const C = 2 * Math.PI * 84;
  const set = (p: number) => {
    if (fg) fg.style.strokeDashoffset = String(C * (1 - p / 100));
    if (n) n.textContent = String(Math.round(p));
    steps.forEach((s, i) => s.classList.toggle("is-done", p >= [60, 85, 100][i]));
  };
  if (fg) fg.style.strokeDasharray = String(C);
  if (reduced) return set(100);
  for (;;) {
    for (let p = 0; p <= 100; p += 1) {
      set(p);
      await sleep(p < 60 ? 28 : 40);
    }
    await sleep(2600);
  }
}

async function loopClass(root: HTMLElement, cls: string, on: number, off: number, reduced: boolean) {
  if (reduced) return root.classList.add(cls);
  for (;;) {
    await sleep(off);
    root.classList.add(cls);
    await sleep(on);
    root.classList.remove(cls);
  }
}

function tilt(stage: HTMLElement, reduced: boolean) {
  const card = stage.querySelector<HTMLElement>(".lp-tilt");
  if (!card || reduced) return;
  let rx = 0;
  let ry = 0;
  let sy = 0;
  const apply = () => (card.style.transform = `rotateX(${18 + rx - sy}deg) rotateY(${-24 + ry}deg) rotateZ(6deg)`);
  stage.addEventListener("pointermove", (e) => {
    const r = stage.getBoundingClientRect();
    ry = ((e.clientX - r.left) / r.width - 0.5) * 18;
    rx = -((e.clientY - r.top) / r.height - 0.5) * 14;
    apply();
  });
  stage.addEventListener("pointerleave", () => ((rx = 0), (ry = 0), apply()));
  addEventListener("scroll", () => ((sy = Math.min(12, scrollY / 40)), apply()), { passive: true });
}

export function initLanding() {
  document.documentElement.classList.add("lp-js");
  void redirectIfSignedIn();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.documentElement.classList.toggle("lp-reduced", reduced);
  const reveal = document.querySelectorAll(".lp-reveal");
  if (reduced || !("IntersectionObserver" in window)) reveal.forEach((el) => el.classList.add("is-in"));
  else {
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && (e.target.classList.add("is-in"), io.unobserve(e.target))),
      { threshold: 0.15, rootMargin: "0px 0px -40px 0px" },
    );
    reveal.forEach((el) => io.observe(el));
  }
  document.querySelectorAll<HTMLElement>("[data-count]").forEach((el) => onVisible(el, () => countUp(el, reduced), 0.5));
  const stage = document.querySelector<HTMLElement>(".lp-stage");
  if (stage) tilt(stage, reduced);
  const yaml = document.querySelector<HTMLElement>("[data-yaml]");
  if (yaml) onVisible(yaml, () => void typeYaml(yaml, reduced));
  const gauge = document.querySelector<HTMLElement>("[data-gauge]");
  if (gauge) onVisible(gauge, () => void runGauge(gauge, reduced));
  const ha = document.querySelector<HTMLElement>("[data-ha]");
  if (ha) onVisible(ha, () => void loopClass(ha, "is-done", 2600, 1800, reduced));
  const fix = document.querySelector<HTMLElement>("[data-fix]");
  if (fix) onVisible(fix, () => void loopClass(fix, "is-fixed", 2400, 2600, reduced));
}

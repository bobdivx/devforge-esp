/**
 * Redirections permanentes des anciennes URL (« Flotte » → « Appareils », « Projets » → « Prod »).
 * Utilisé par serve.mjs (prod) et par le middleware Vite (dev / preview).
 */

const PAGES = new Set(["flash", "fiche", "composants", "nouveau"]);

function withQuery(base, query) {
  if (!query) return base;
  return base.includes("?") ? `${base}&${query.slice(1)}` : `${base}${query}`;
}

/** Renvoie la nouvelle adresse (avec la query) ou null si l'URL n'est pas concernée. */
export function legacyRedirectTarget(url = "") {
  const raw = String(url);
  const cut = raw.indexOf("?");
  const path = cut >= 0 ? raw.slice(0, cut) : raw;
  const query = cut >= 0 ? raw.slice(cut) : "";
  if (path === "/flotte" || path === "/flotte/") return withQuery("/appareils", query);
  // Anciennes pages Projets → Prod (la création passe par l'assistant, dans le stage demandé).
  if (path === "/projets/nouveau" || path === "/projets/nouveau/") {
    return withQuery("/appareils/flash", query.includes("stage=") ? query : `?stage=production${query ? `&${query.slice(1)}` : ""}`);
  }
  if (path === "/projets" || path.startsWith("/projets/")) return "/prod";
  if (path === "/nouveau" || path === "/nouveau/") return withQuery("/appareils/flash", query);

  const legacy = path.match(/^\/flotte\/([^/]+)\/?$/);
  if (legacy) {
    const sub = legacy[1];
    if (sub === "nouveau") return withQuery("/appareils/flash", query);
    if (PAGES.has(sub)) return withQuery(`/appareils/${sub}`, query);
    // Ancien lien direct /flotte/<id> → fiche de l'appareil
    return withQuery(`/appareils/fiche?id=${encodeURIComponent(decodeURIComponent(sub))}`, query);
  }
  if (path.startsWith("/flotte/")) return withQuery(`/appareils/${path.slice("/flotte/".length)}`, query);

  // Lien direct /appareils/<id> (pas de page statique par appareil) → fiche
  const direct = path.match(/^\/appareils\/([^/.]+)\/?$/);
  if (direct && !PAGES.has(direct[1])) {
    return withQuery(`/appareils/fiche?id=${encodeURIComponent(decodeURIComponent(direct[1]))}`, query);
  }
  return null;
}

/** Écrit un 301 si besoin ; renvoie true quand la réponse est partie. */
export function handleLegacyRedirect(req, res) {
  const method = (req.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return false;
  let target = null;
  try {
    target = legacyRedirectTarget(req.url || "");
  } catch {
    target = null;
  }
  if (!target) return false;
  res.statusCode = 301;
  res.setHeader("location", target);
  res.setHeader("cache-control", "public, max-age=3600");
  res.end();
  return true;
}

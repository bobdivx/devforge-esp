/** @jsxImportSource preact */
import { Check, Copy, ExternalLink, Eye, EyeOff, Home, KeyRound, Loader2 } from "lucide-preact";
import { useEffect, useState } from "preact/hooks";
import { apiJson } from "../lib/spaces";

interface HaEntry {
  entryId: string;
  title: string;
  state: string;
  entities: number | null;
  link: string;
}

interface HaStatus {
  configured: boolean;
  haUrl?: string;
  entry?: HaEntry | null;
  discovery?: { flowId: string; step: string; source: string } | null;
}

interface AddResult {
  status: "added" | "already";
  entry: HaEntry | null;
  viaDiscovery: boolean;
  name: string;
  keyCheckedOnDevice: boolean;
}

interface KeyReveal {
  key: string;
  verified: { device: boolean; deviceStatus: string; lastBuild: { same: boolean; jobId: string; at: string } | null };
}

function entitiesText(n: number | null | undefined) {
  if (n == null) return "";
  return `${n} entité${n > 1 ? "s" : ""}`;
}

/**
 * Section « Home Assistant » de la fiche : ajout en un clic (config flow ESPHome côté serveur,
 * la clé ne transite pas par le navigateur) et, en secours, la clé de chiffrement à la demande.
 * `compact` : bandeau pour l'onglet Live, masqué une fois l'appareil dans HA.
 */
export function HomeAssistantPanel({ deviceId, deviceName, compact = false }: { deviceId: string; deviceName: string; compact?: boolean }) {
  const [status, setStatus] = useState<HaStatus | null>(null);
  const [statusError, setStatusError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AddResult | null>(null);
  const [error, setError] = useState("");
  const [reveal, setReveal] = useState<KeyReveal | null>(null);
  const [shown, setShown] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyError, setKeyError] = useState("");
  const [copied, setCopied] = useState(false);

  const base = `/api/devices/${encodeURIComponent(deviceId)}`;

  useEffect(() => {
    let alive = true;
    apiJson<HaStatus>(`${base}/home-assistant`, { cache: "no-store" })
      .then((s) => alive && setStatus(s))
      .catch((e) => alive && setStatusError(e instanceof Error ? e.message : "Home Assistant indisponible."));
    return () => {
      alive = false;
    };
  }, [deviceId]);

  // Ne garde pas la clé en mémoire quand on quitte la fiche.
  useEffect(() => () => setReveal(null), []);

  async function add() {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const out = await apiJson<AddResult>(`${base}/home-assistant`, { method: "POST", body: "{}", cache: "no-store" });
      setResult(out);
      setStatus((s) => ({ ...(s || { configured: true }), entry: out.entry, discovery: null }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ajout impossible.");
    } finally {
      setBusy(false);
    }
  }

  async function revealKey() {
    if (!window.confirm("Afficher la clé de chiffrement de l’API native ? Elle donne le contrôle complet de l’appareil : ne la partagez pas.")) return;
    setKeyBusy(true);
    setKeyError("");
    try {
      const out = await apiJson<KeyReveal>(`${base}/esphome/encryption-key`, { method: "POST", body: JSON.stringify({ confirm: true }), cache: "no-store" });
      setReveal(out);
      setShown(true);
    } catch (e) {
      setKeyError(e instanceof Error ? e.message : "Clé indisponible.");
    } finally {
      setKeyBusy(false);
    }
  }

  async function copy() {
    if (!reveal) return;
    try {
      await navigator.clipboard.writeText(reveal.key);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setShown(true);
    }
  }

  const entry = status?.entry || null;
  const already = Boolean(entry);

  if (compact) {
    if (!status?.configured || already) return null;
    return (
      <div class="surface flex flex-wrap items-center gap-3 p-4" data-testid="ha-live">
        <Home class="h-5 w-5 text-teal" aria-hidden="true" />
        <div class="min-w-0 flex-1 text-sm">
          <p class="font-medium">Pas encore dans Home Assistant</p>
          <p class="text-base-content/65">
            {status.discovery ? "Home Assistant l’a découvert et attend la clé : DevForge peut terminer l’ajout." : "DevForge peut l’ajouter avec la bonne clé, sans copier-coller."}
          </p>
        </div>
        <a class="btn btn-primary min-h-11 rounded-2xl" href="?onglet=reglages#home-assistant">
          Ajouter à Home Assistant
        </a>
      </div>
    );
  }

  return (
    <section id="home-assistant" class="surface flex flex-col gap-4 p-4" data-testid="ha-panel">
      <div class="flex items-center gap-2">
        <Home class="h-5 w-5 text-teal" aria-hidden="true" />
        <h2 class="text-base font-semibold">Home Assistant</h2>
      </div>

      {!status && !statusError ? (
        <p class="flex items-center gap-2 text-sm text-base-content/60">
          <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" /> Vérification dans Home Assistant…
        </p>
      ) : null}
      {statusError ? <p class="text-sm text-error">{statusError}</p> : null}

      {status && !status.configured ? (
        <p class="text-sm text-base-content/70">
          Aucune connexion Home Assistant : configurez-la dans <a class="link" href="/admin/home-assistant">Admin → Home Assistant</a>, ou utilisez la clé ci-dessous.
        </p>
      ) : null}

      {status?.configured && already && entry ? (
        <div class="rounded-2xl bg-teal-soft p-3 text-sm" role="status">
          <p class="flex items-center gap-2 font-medium text-teal">
            <Check class="h-4 w-4" aria-hidden="true" />
            {result?.status === "added"
              ? `${result.name || deviceName} ajouté à Home Assistant${entry.entities != null ? ` : ${entitiesText(entry.entities)}` : ""}`
              : `Déjà dans Home Assistant${entry.entities != null ? ` (${entitiesText(entry.entities)})` : ""}`}
          </p>
          <a class="link mt-1 inline-flex items-center gap-1" href={entry.link} target="_blank" rel="noopener noreferrer">
            Ouvrir « {entry.title || deviceName} » dans Home Assistant <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      ) : null}

      {status?.configured && !already ? (
        <div class="flex flex-col gap-2">
          <p class="text-sm text-base-content/70">
            {status.discovery
              ? "Home Assistant a découvert cet appareil et attend sa clé de chiffrement. Un clic : DevForge termine l’ajout avec la clé du firmware actuel."
              : "Un clic : DevForge déclare l’appareil dans Home Assistant (intégration ESPHome, port 6053) avec la clé du firmware actuel."}
          </p>
          <button class="btn btn-primary min-h-12 w-full rounded-2xl sm:w-fit" type="button" disabled={busy} onClick={() => void add()}>
            {busy ? <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" /> : <Home class="h-4 w-4" aria-hidden="true" />}
            {busy ? "Ajout en cours…" : "Ajouter à Home Assistant"}
          </button>
          {error ? (
            <p class="rounded-2xl bg-error/10 p-3 text-sm text-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}

      <details class="rounded-2xl border border-base-content/10 p-3" open={Boolean(reveal)}>
        <summary class="cursor-pointer text-sm font-medium">Afficher la clé de chiffrement (secours)</summary>
        <div class="mt-3 flex flex-col gap-2 text-sm">
          {!reveal ? (
            <>
              <p class="text-base-content/65">Si l’ajout automatique échoue, collez cette clé dans Home Assistant → Paramètres → Appareils et services → ESPHome.</p>
              <button class="btn btn-outline min-h-11 w-fit rounded-2xl" type="button" disabled={keyBusy} onClick={() => void revealKey()}>
                {keyBusy ? <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" /> : <KeyRound class="h-4 w-4" aria-hidden="true" />}
                Afficher la clé de chiffrement
              </button>
              {keyError ? <p class="text-error">{keyError}</p> : null}
            </>
          ) : (
            <>
              <div class="flex flex-wrap items-center gap-2">
                <code class="min-w-0 flex-1 break-all rounded-xl bg-base-200 px-3 py-2 font-mono text-xs" data-testid="ha-key">
                  {shown ? reveal.key : "•".repeat(44)}
                </code>
                <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" onClick={() => setShown((v) => !v)} aria-label={shown ? "Masquer la clé" : "Montrer la clé"}>
                  {shown ? <EyeOff class="h-4 w-4" aria-hidden="true" /> : <Eye class="h-4 w-4" aria-hidden="true" />}
                </button>
                <button class="btn btn-outline min-h-11 rounded-2xl" type="button" onClick={() => void copy()}>
                  {copied ? <Check class="h-4 w-4" aria-hidden="true" /> : <Copy class="h-4 w-4" aria-hidden="true" />}
                  {copied ? "Copiée" : "Copier"}
                </button>
              </div>
              <p class="text-base-content/65">À coller dans Home Assistant → ESPHome (champ « Clé de chiffrement »).</p>
              <p class={reveal.verified.device ? "text-teal" : "text-warning"}>
                {reveal.verified.device
                  ? "✓ Vérifiée à l’instant : la carte accepte cette clé (c’est celle du firmware en service)."
                  : `Non vérifiée sur la carte (${reveal.verified.deviceStatus || "injoignable"}) : c’est la clé enregistrée pour les compilations DevForge.`}
                {reveal.verified.lastBuild ? (reveal.verified.lastBuild.same ? " Identique au dernier firmware compilé." : " ⚠ Différente du dernier firmware compilé : recompilez et flashez.") : ""}
              </p>
              <button class="btn btn-ghost min-h-11 w-fit rounded-2xl" type="button" onClick={() => setReveal(null)}>
                Masquer
              </button>
            </>
          )}
        </div>
      </details>
    </section>
  );
}

/** @jsxImportSource preact */
import { Check, Copy, ExternalLink, Eye, EyeOff, Home, KeyRound, Loader2 } from "lucide-preact";
import { useEffect, useState } from "preact/hooks";
import { apiJson } from "../lib/spaces";
import { t } from "../i18n";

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
  return t("homeAssistantPanel.text", { n, p1: n > 1 ? "s" : "" });
}

/**
 * Section « Home Assistant » de la fiche : ajout en un clic (config flow ESPHome côté serveur,
 * la clé ne transite pas par le navigateur) et, en secours, la clé de chiffrement à la demande.
 */
export function HomeAssistantPanel({ deviceId, deviceName }: { deviceId: string; deviceName: string }) {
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
      .catch((e) => alive && setStatusError(e instanceof Error ? e.message : t("homeAssistantPanel.home_assistant_unavailable")));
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
      setError(e instanceof Error ? e.message : t("homeAssistantPanel.couldn_t_add"));
    } finally {
      setBusy(false);
    }
  }

  async function revealKey() {
    if (!window.confirm(t("homeAssistantPanel.show_native_api_encryption_key"))) return;
    setKeyBusy(true);
    setKeyError("");
    try {
      const out = await apiJson<KeyReveal>(`${base}/esphome/encryption-key`, { method: "POST", body: JSON.stringify({ confirm: true }), cache: "no-store" });
      setReveal(out);
      setShown(true);
    } catch (e) {
      setKeyError(e instanceof Error ? e.message : t("homeAssistantPanel.key_unavailable"));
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

  // Déjà dans Home Assistant : une simple ligne (pas de carte), lien d'ouverture inclus.
  if (status?.configured && already && entry) {
    return (
      <p id="home-assistant" class="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-sm" data-testid="ha-panel" role="status">
        <Check class="h-4 w-4 shrink-0 text-teal" aria-hidden="true" />
        <span class="font-medium text-teal">
          {result?.status === "added"
            ? t("homeAssistantPanel.added_home_assistant", { p0: result.name || deviceName, p1: entry.entities != null ? ` : ${entitiesText(entry.entities)}` : "" })
            : t("homeAssistantPanel.already_home_assistant", { p0: entry.entities != null ? ` (${entitiesText(entry.entities)})` : "" })}
        </span>
        <a class="link inline-flex items-center gap-1" href={entry.link} target="_blank" rel="noopener noreferrer">
          {t("homeAssistantPanel.open_home_assistant", { p0: entry.title || deviceName })} <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </p>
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
          <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" /> {t("homeAssistantPanel.checking_home_assistant")}
        </p>
      ) : null}
      {statusError ? <p class="text-sm text-error">{statusError}</p> : null}

      {status && !status.configured ? (
        <p class="text-sm text-base-content/70">
          {t("homeAssistantPanel.no_home_assistant_connection_set")} <a class="link" href="/admin/home-assistant">{t("homeAssistantPanel.admin_home_assistant")}</a>{t("homeAssistantPanel.use_key_below")}
        </p>
      ) : null}

      {status?.configured && already && entry ? (
        <div class="rounded-2xl bg-teal-soft p-3 text-sm" role="status">
          <p class="flex items-center gap-2 font-medium text-teal">
            <Check class="h-4 w-4" aria-hidden="true" />
            {result?.status === "added"
              ? t("homeAssistantPanel.added_home_assistant", { p0: result.name || deviceName, p1: entry.entities != null ? ` : ${entitiesText(entry.entities)}` : "" })
              : t("homeAssistantPanel.already_home_assistant", { p0: entry.entities != null ? ` (${entitiesText(entry.entities)})` : "" })}
          </p>
          <a class="link mt-1 inline-flex items-center gap-1" href={entry.link} target="_blank" rel="noopener noreferrer">
            {t("homeAssistantPanel.open_home_assistant", { p0: entry.title || deviceName })} <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      ) : null}

      {status?.configured && !already ? (
        <div class="flex flex-col gap-2">
          <p class="text-sm text-base-content/70">
            {status.discovery
              ? t("homeAssistantPanel.home_assistant_discovered_device_waiting")
              : t("homeAssistantPanel.one_click_devforge_registers_device")}
          </p>
          <button class="btn btn-primary min-h-12 w-full rounded-2xl sm:w-fit" type="button" disabled={busy} onClick={() => void add()}>
            {busy ? <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" /> : <Home class="h-4 w-4" aria-hidden="true" />}
            {busy ? t("homeAssistantPanel.adding") : t("homeAssistantPanel.add_home_assistant")}
          </button>
          {error ? (
            <p class="rounded-2xl bg-error/10 p-3 text-sm text-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}

      <details class="rounded-2xl border border-base-content/10 p-3" open={Boolean(reveal)}>
        <summary class="cursor-pointer text-sm font-medium">{t("homeAssistantPanel.show_encryption_key_fallback")}</summary>
        <div class="mt-3 flex flex-col gap-2 text-sm">
          {!reveal ? (
            <>
              <p class="text-base-content/65">{t("homeAssistantPanel.if_automatic_adding_fails_paste")}</p>
              <button class="btn btn-outline min-h-11 w-fit rounded-2xl" type="button" disabled={keyBusy} onClick={() => void revealKey()}>
                {keyBusy ? <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" /> : <KeyRound class="h-4 w-4" aria-hidden="true" />}
                {t("homeAssistantPanel.show_encryption_key")}
              </button>
              {keyError ? <p class="text-error">{keyError}</p> : null}
            </>
          ) : (
            <>
              <div class="flex flex-wrap items-center gap-2">
                <code class="min-w-0 flex-1 break-all rounded-xl bg-base-200 px-3 py-2 font-mono text-xs" data-testid="ha-key">
                  {shown ? reveal.key : "•".repeat(44)}
                </code>
                <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" onClick={() => setShown((v) => !v)} aria-label={shown ? t("homeAssistantPanel.hide_key") : t("homeAssistantPanel.show_key")}>
                  {shown ? <EyeOff class="h-4 w-4" aria-hidden="true" /> : <Eye class="h-4 w-4" aria-hidden="true" />}
                </button>
                <button class="btn btn-outline min-h-11 rounded-2xl" type="button" onClick={() => void copy()}>
                  {copied ? <Check class="h-4 w-4" aria-hidden="true" /> : <Copy class="h-4 w-4" aria-hidden="true" />}
                  {copied ? t("homeAssistantPanel.copied") : t("common.copy")}
                </button>
              </div>
              <p class="text-base-content/65">{t("homeAssistantPanel.paste_into_home_assistant_esphome")}</p>
              <p class={reveal.verified.device ? "text-teal" : "text-warning"}>
                {reveal.verified.device
                  ? t("homeAssistantPanel.just_verified_board_accepts_key")
                  : t("homeAssistantPanel.not_verified_board_key_saved", { p0: reveal.verified.deviceStatus || "injoignable" })}
                {reveal.verified.lastBuild ? (reveal.verified.lastBuild.same ? t("homeAssistantPanel.same_as_latest_built_firmware") : t("homeAssistantPanel.differs_from_latest_built_firmware")) : ""}
              </p>
              <button class="btn btn-ghost min-h-11 w-fit rounded-2xl" type="button" onClick={() => setReveal(null)}>
                {t("homeAssistantPanel.hide")}
              </button>
            </>
          )}
        </div>
      </details>
    </section>
  );
}

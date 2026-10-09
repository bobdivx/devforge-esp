/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { apiJson } from "../lib/spaces";
import { Banner, Field, Loading, Locked, useGuard } from "./Spaces";

interface Probe {
  configured: boolean;
  ok: boolean;
  state: string;
  url: string;
  version: string;
  location: string;
  message: string;
}

interface Settings {
  url: string;
  configured: boolean;
  tokenHint: string;
  probe?: Probe;
}

function verdict(probe: Probe | null): { label: string; detail: string; ok: boolean } {
  if (!probe || probe.state === "missing") {
    return { label: "Non relié", detail: "Ajoutez l’URL et un jeton longue durée.", ok: false };
  }
  if (probe.ok) {
    const where = [probe.location, probe.version].filter(Boolean).join(" · ");
    return { label: "Connecté", detail: where || probe.message || "API Home Assistant joignable.", ok: true };
  }
  if (probe.state === "denied") return { label: "Jeton refusé", detail: probe.message || "Le jeton n’est pas accepté.", ok: false };
  if (probe.state === "unreachable") return { label: "Injoignable", detail: probe.message || "Aucune réponse.", ok: false };
  return { label: "Indisponible", detail: probe.message || "Connexion impossible.", ok: false };
}

export function HomeAssistantPanel({ compact = false }: { compact?: boolean }) {
  const guard = useGuard("admin");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"" | "save" | "test">("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [hint, setHint] = useState("");
  const [probe, setProbe] = useState<Probe | null>(null);

  useEffect(() => {
    if (guard.loading || guard.denied) return;
    let stopped = false;
    void apiJson<Settings>("/api/integrations/home-assistant")
      .then((data) => {
        if (stopped) return;
        setUrl(data.url || "");
        setHint(data.tokenHint || "");
        setProbe(data.probe || null);
      })
      .catch((err) => {
        if (!stopped) setError(err instanceof Error ? err.message : "Lecture impossible.");
      })
      .finally(() => {
        if (!stopped) setReady(true);
      });
    return () => {
      stopped = true;
    };
  }, [guard.loading, guard.denied]);

  async function save() {
    setBusy("save");
    setError(null);
    try {
      const saved = await apiJson<Settings>("/api/integrations/home-assistant", {
        method: "PATCH",
        body: JSON.stringify({ url, token }),
      });
      setUrl(saved.url || "");
      setHint(saved.tokenHint || "");
      setToken("");
      setProbe(saved.probe || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Enregistrement impossible.");
    } finally {
      setBusy("");
    }
  }

  async function test() {
    setBusy("test");
    setError(null);
    try {
      const next = await apiJson<Probe>("/api/integrations/home-assistant/test", {
        method: "POST",
        body: JSON.stringify({ url, token }),
      });
      setProbe(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Test impossible.");
    } finally {
      setBusy("");
    }
  }

  if (guard.loading || (!ready && !guard.denied)) return <Loading label="Lecture Home Assistant…" />;
  if (guard.denied) return <Locked space="admin" />;

  const shown = verdict(probe);

  return (
    <div class="flex flex-col gap-4">
      <Banner message={error} />
      <section class="surface p-4">
        <div class="flex items-center gap-3">
          <span class={`h-3 w-3 shrink-0 rounded-full ${shown.ok ? "bg-success" : "bg-warning"}`} aria-hidden="true" />
          <div class="min-w-0">
            <p class="font-medium">{busy ? "Test en cours…" : shown.label}</p>
            <p class="truncate text-sm text-base-content/65">{probe?.url || url || "Aucune URL"}</p>
          </div>
        </div>
        <p class="mt-3 text-sm text-base-content/75">{shown.detail}</p>
        {hint ? <p class="mt-2 text-xs text-base-content/55">Jeton enregistré {hint}. Laissez le champ vide pour le conserver.</p> : null}
      </section>
      <section class="surface flex flex-col gap-4 p-4">
        {!compact ? <h2 class="font-display text-2xl font-medium">Jeton longue durée</h2> : null}
        <p class="text-sm text-base-content/65">
          Dans Home Assistant : profil → jetons d’accès longue durée. Le jeton reste côté serveur et n’est plus réaffiché.
        </p>
        <Field label="URL">
          <input
            class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
            placeholder="https://home.exemple.tld"
            value={url}
            autoComplete="off"
            spellcheck={false}
            disabled={busy !== ""}
            onInput={(event) => setUrl((event.currentTarget as HTMLInputElement).value)}
          />
        </Field>
        <Field label="Jeton">
          <input
            class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
            type="password"
            placeholder={hint ? "Nouveau jeton (optionnel)" : "eyJ…"}
            value={token}
            autoComplete="off"
            spellcheck={false}
            disabled={busy !== ""}
            onInput={(event) => setToken((event.currentTarget as HTMLInputElement).value)}
          />
        </Field>
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-primary min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void save()}>
            {busy === "save" ? "Enregistrement…" : "Enregistrer"}
          </button>
          <button class="btn btn-outline min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void test()}>
            Tester
          </button>
        </div>
      </section>
    </div>
  );
}

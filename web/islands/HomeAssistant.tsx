/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { apiJson } from "../lib/spaces";
import { Banner, Field, Loading, Locked, useGuard } from "./Spaces";
import { t } from "../i18n";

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
    return { label: t("homeAssistant.not_linked"), detail: t("homeAssistant.add_url_long_lived_token"), ok: false };
  }
  if (probe.ok) {
    const where = [probe.location, probe.version].filter(Boolean).join(" · ");
    return { label: t("common.connected"), detail: where || probe.message || t("homeAssistant.home_assistant_api_reachable"), ok: true };
  }
  if (probe.state === "denied") return { label: t("homeAssistant.token_refused"), detail: probe.message || t("homeAssistant.token_wasn_t_accepted"), ok: false };
  if (probe.state === "unreachable") return { label: t("common.unreachable"), detail: probe.message || t("homeAssistant.no_response"), ok: false };
  return { label: t("homeAssistant.unavailable"), detail: probe.message || t("homeAssistant.couldn_t_connect"), ok: false };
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
        if (!stopped) setError(err instanceof Error ? err.message : t("common.couldn_t_load"));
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
      setError(err instanceof Error ? err.message : t("common.couldn_t_save"));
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
      setError(err instanceof Error ? err.message : t("common.test_failed"));
    } finally {
      setBusy("");
    }
  }

  if (guard.loading || (!ready && !guard.denied)) return <Loading label={t("homeAssistant.loading_home_assistant")} />;
  if (guard.denied) return <Locked space="admin" />;

  const shown = verdict(probe);

  return (
    <div class="flex flex-col gap-4">
      <Banner message={error} />
      <section class="surface p-4">
        <div class="flex items-center gap-3">
          <span class={`h-3 w-3 shrink-0 rounded-full ${shown.ok ? "bg-success" : "bg-warning"}`} aria-hidden="true" />
          <div class="min-w-0">
            <p class="font-medium">{busy ? t("common.testing") : shown.label}</p>
            <p class="truncate text-sm text-base-content/65">{probe?.url || url || t("homeAssistant.no_url")}</p>
          </div>
        </div>
        <p class="mt-3 text-sm text-base-content/75">{shown.detail}</p>
        {hint ? <p class="mt-2 text-xs text-base-content/55">{t("homeAssistant.token_saved_leave_field_empty", { hint })}</p> : null}
      </section>
      <section class="surface flex flex-col gap-4 p-4">
        {!compact ? <h2 class="font-display text-2xl font-medium">{t("homeAssistant.long_lived_token")}</h2> : null}
        <p class="text-sm text-base-content/65">
          {t("homeAssistant.home_assistant_profile_long_lived")}
        </p>
        <Field label="URL">
          <input
            class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
            placeholder={t("homeAssistant.url_placeholder")}
            value={url}
            autoComplete="off"
            spellcheck={false}
            disabled={busy !== ""}
            onInput={(event) => setUrl((event.currentTarget as HTMLInputElement).value)}
          />
        </Field>
        <Field label={t("homeAssistant.token")}>
          <input
            class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
            type="password"
            placeholder={hint ? t("homeAssistant.new_token_optional") : "eyJ…"}
            value={token}
            autoComplete="off"
            spellcheck={false}
            disabled={busy !== ""}
            onInput={(event) => setToken((event.currentTarget as HTMLInputElement).value)}
          />
        </Field>
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-primary min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void save()}>
            {busy === "save" ? t("homeAssistant.saving") : t("common.save")}
          </button>
          <button class="btn btn-outline min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void test()}>
            {t("common.test")}
          </button>
        </div>
      </section>
    </div>
  );
}

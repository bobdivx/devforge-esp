/** @jsxImportSource preact */
import { Eye, EyeOff, Plus, Trash2, Wifi } from "lucide-preact";
import { useEffect, useState } from "preact/hooks";
import { apiJson } from "../lib/spaces";
import { Banner, Loading, Locked, useGuard } from "./Spaces";
import { t } from "../i18n";

interface WifiSecret {
  id: string;
  ssid: string;
  priority: number;
  passwordMasked?: string;
  password?: string;
}

export function WifiSecretsAdmin() {
  const guard = useGuard("admin");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<"save" | "delete" | "">("");
  const [error, setError] = useState<string | null>(null);
  const [secrets, setSecrets] = useState<WifiSecret[]>([]);
  const [editId, setEditId] = useState<string | null>(null);
  const [formSsid, setFormSsid] = useState("");
  const [formPassword, setFormPassword] = useState("");
  const [formPriority, setFormPriority] = useState(0);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    let stopped = false;
    if (guard.loading || guard.denied) return;
    (async () => {
      try {
        const data = await apiJson<WifiSecret[]>("/api/admin/wifi-secrets");
        if (stopped) return;
        setSecrets(data);
        setReady(true);
      } catch (err) {
        if (stopped) return;
        setError(err instanceof Error ? err.message : t("common.couldn_t_load"));
      }
    })();
    return () => {
      stopped = true;
    };
  }, [guard.loading, guard.denied]);

  async function save() {
    if (!formSsid.trim()) {
      setError(t("wifiSecretsAdmin.ssid_required"));
      return;
    }
    setBusy("save");
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        ssid: formSsid.trim(),
        priority: formPriority,
      };
      if (editId) {
        payload.id = editId;
        if (formPassword) {
          payload.password = formPassword;
        } else {
          payload.password = "UNCHANGED";
        }
      } else {
        if (!formPassword) {
          setError(t("wifiSecretsAdmin.password_required_new_network"));
          setBusy("");
          return;
        }
        payload.password = formPassword;
      }
      const saved = await apiJson<WifiSecret>("/api/admin/wifi-secrets", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setSecrets((prev) => {
        const idx = prev.findIndex((s) => s.id === saved.id);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = { ...saved, passwordMasked: "••••••••" };
          return copy.sort((a, b) => b.priority - a.priority);
        }
        return [...prev, { ...saved, passwordMasked: "••••••••" }].sort((a, b) => b.priority - a.priority);
      });
      setEditId(null);
      setFormSsid("");
      setFormPassword("");
      setFormPriority(0);
      setShowPassword(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("wifiSecretsAdmin.couldn_t_save"));
    }
    setBusy("");
  }

  async function remove(id: string) {
    if (!confirm(t("wifiSecretsAdmin.delete_wi_fi_network"))) return;
    setBusy("delete");
    setError(null);
    try {
      await apiJson(`/api/admin/wifi-secrets/${encodeURIComponent(id)}`, { method: "DELETE" });
      setSecrets((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.couldn_t_delete"));
    }
    setBusy("");
  }

  function edit(secret: WifiSecret) {
    setEditId(secret.id);
    setFormSsid(secret.ssid);
    setFormPassword("");
    setFormPriority(secret.priority);
    setShowPassword(false);
  }

  function cancel() {
    setEditId(null);
    setFormSsid("");
    setFormPassword("");
    setFormPriority(0);
    setShowPassword(false);
  }

  if (guard.loading) return <Loading label={t("common.loading")} />;
  if (guard.denied) return <Locked space="admin" />;

  return (
    <div class="flex max-w-4xl flex-col gap-4">
      <Banner message={error} />
      
      <section class="surface flex flex-col gap-4 p-4">
        <div>
          <h2 class="font-display text-2xl font-medium">{t("wifiSecretsAdmin.default_wi_fi_networks")}</h2>
          <p class="mt-1 text-sm text-base-content/65">
            {t("wifiSecretsAdmin.automatic_prefill_flash_wizard_web")}
          </p>
        </div>

        {secrets.length === 0 && ready ? (
          <div class="rounded-2xl border border-dashed border-base-content/15 bg-base-200/30 px-6 py-8 text-center">
            <Wifi size={32} class="mx-auto mb-2 text-base-content/40" aria-hidden="true" />
            <p class="font-medium text-base-content/65">{t("wifiSecretsAdmin.no_wi_fi_network_configured")}</p>
            <p class="mt-1 text-sm text-base-content/50">
              {t("wifiSecretsAdmin.add_network_prefill_flash_wizard")}
            </p>
          </div>
        ) : null}

        {secrets.length > 0 ? (
          <div class="flex flex-col gap-2">
            {secrets.map((secret) => (
              <div
                key={secret.id}
                class="flex items-center gap-3 rounded-2xl border border-base-content/10 bg-base-100 p-3"
              >
                <Wifi size={20} class="shrink-0 text-primary" aria-hidden="true" />
                <div class="min-w-0 flex-1">
                  <p class="truncate font-semibold">{secret.ssid}</p>
                  <p class="text-sm text-base-content/65">
                    {t("wifiSecretsAdmin.priority_password", { priority: secret.priority, passwordMasked: secret.passwordMasked })}
                  </p>
                </div>
                <button
                  type="button"
                  class="btn btn-ghost btn-sm rounded-xl"
                  disabled={busy !== ""}
                  onClick={() => edit(secret)}
                >
                  {t("wifiSecretsAdmin.edit")}
                </button>
                <button
                  type="button"
                  class="btn btn-ghost btn-sm rounded-xl text-error"
                  disabled={busy !== ""}
                  onClick={() => void remove(secret.id)}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <section class="surface flex flex-col gap-4 p-4">
        <h3 class="font-display text-xl font-medium">{editId ? t("wifiSecretsAdmin.edit") : t("common.add")} {t("wifiSecretsAdmin.network")}</h3>
        
        <label class="flex flex-col gap-1 text-sm">
          {t("wifiSecretsAdmin.ssid_network_name")}
          <input
            type="text"
            class="input input-bordered min-h-11 rounded-2xl"
            placeholder={t("wifiSecretsAdmin.ssid_placeholder")}
            maxLength={64}
            value={formSsid}
            onInput={(e) => setFormSsid((e.target as HTMLInputElement).value)}
          />
        </label>

        <label class="flex flex-col gap-1 text-sm">
          {t("wifiSecretsAdmin.wi_fi_password", { p0: editId ? t("wifiSecretsAdmin.leave_empty_keep") : "" })}
          <div class="flex gap-2">
            <input
              type={showPassword ? "text" : "password"}
              class="input input-bordered min-h-11 flex-1 rounded-2xl font-mono"
              placeholder={editId ? "••••••••" : t("common.password")}
              maxLength={64}
              value={formPassword}
              onInput={(e) => setFormPassword((e.target as HTMLInputElement).value)}
            />
            <button
              type="button"
              class="btn btn-ghost min-h-11 rounded-2xl"
              onClick={() => setShowPassword(!showPassword)}
            >
              {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
          </div>
          <p class="text-xs text-base-content/55">
            {t("wifiSecretsAdmin.aes_256_gcm_encrypted_at")}
          </p>
        </label>

        <label class="flex flex-col gap-1 text-sm">
          {t("wifiSecretsAdmin.priority_failover_order_higher_preferred")}
          <input
            type="number"
            class="input input-bordered min-h-11 rounded-2xl"
            min={0}
            max={999}
            value={formPriority}
            onInput={(e) => setFormPriority(Number((e.target as HTMLInputElement).value) || 0)}
          />
        </label>

        <div class="flex gap-2">
          <button
            type="button"
            class="btn btn-primary min-h-11 flex-1 rounded-2xl"
            disabled={busy !== ""}
            onClick={() => void save()}
          >
            {busy === "save" ? (
              t("wifiSecretsAdmin.saving")
            ) : editId ? (
              t("common.save")
            ) : (
              <>
                <Plus size={18} aria-hidden="true" /> {t("common.add")}
              </>
            )}
          </button>
          {editId ? (
            <button
              type="button"
              class="btn btn-ghost min-h-11 rounded-2xl"
              disabled={busy !== ""}
              onClick={cancel}
            >
              {t("common.cancel")}
            </button>
          ) : null}
        </div>
      </section>

      <section class="surface flex flex-col gap-3 p-4">
        <h3 class="font-display text-xl font-medium">{t("wifiSecretsAdmin.usage")}</h3>
        <div class="rounded-xl bg-base-200/50 p-3 font-mono text-sm">
          <p class="text-base-content/65">{t("wifiSecretsAdmin.flash_wizard_web_serial")}</p>
          <p class="mt-1">{t("wifiSecretsAdmin.automatic_prefill_default_wi_fi")}</p>
          <p class="mt-3 text-base-content/65">{t("wifiSecretsAdmin.multi_network_firmware")}</p>
          <p class="mt-1">{t("wifiSecretsAdmin.automatic_failover_if_network_unavailabl")}</p>
          <p class="mt-3 text-base-content/65"># YAML (!secret)</p>
          <p class="mt-1">wifi_ssid: !secret wifi_ssid</p>
          <p>wifi_password: !secret wifi_password</p>
        </div>
        <p class="text-xs text-base-content/55">
          {t("wifiSecretsAdmin.required_environment_variable")} <code class="rounded bg-base-200 px-1">DFESP_ENCRYPTION_KEY</code> {t("wifiSecretsAdmin.64_hex_characters_32_bytes")}
        </p>
      </section>
    </div>
  );
}

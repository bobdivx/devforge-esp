import { useState } from "preact/hooks";
import { t } from "../i18n";

export default function CatalogSyncAdmin() {
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function startSync() {
    setSyncing(true);
    setMessage(null);
    setError(null);

    try {
      const response = await fetch("/api/esphome/catalog/sync", {
        method: "POST",
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || t("catalogSyncAdmin.sync_error"));
      }

      const data = await response.json();
      setMessage(data.message || t("catalogSyncAdmin.sync_started"));
      
      // Attendre un peu puis rafraîchir les stats
      setTimeout(() => {
        window.location.reload();
      }, 3000);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div class="card bg-base-100 shadow-lg">
      <div class="card-body">
        <h2 class="card-title">{t("common.esphome_catalog")}</h2>
        <p class="text-sm opacity-70">
          {t("catalogSyncAdmin.sync_devices_from_github_com")}
        </p>

        {message && (
          <div class="alert alert-success">
            <span>{message}</span>
          </div>
        )}

        {error && (
          <div class="alert alert-error">
            <span>{error}</span>
          </div>
        )}

        <div class="card-actions justify-end">
          <a href="/catalogue" class="btn btn-ghost">
            {t("catalogSyncAdmin.view_catalog")}
          </a>
          <button
            class="btn btn-primary"
            onClick={startSync}
            disabled={syncing}
          >
            {syncing ? (
              <>
                <span class="loading loading-spinner"></span>
                {t("catalogSyncAdmin.syncing")}
              </>
            ) : (
              <>{t("catalogSyncAdmin.sync")}</>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

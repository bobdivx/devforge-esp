import { useState } from "preact/hooks";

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
        throw new Error(data.error || "Erreur lors de la synchronisation");
      }

      const data = await response.json();
      setMessage(data.message || "Synchronisation démarrée");
      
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
        <h2 class="card-title">📚 Catalogue ESPHome</h2>
        <p class="text-sm opacity-70">
          Synchroniser les appareils depuis github.com/esphome/esphome-devices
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
            Voir le catalogue
          </a>
          <button
            class="btn btn-primary"
            onClick={startSync}
            disabled={syncing}
          >
            {syncing ? (
              <>
                <span class="loading loading-spinner"></span>
                Synchronisation...
              </>
            ) : (
              <>🔄 Synchroniser</>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

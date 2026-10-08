/** @jsxImportSource preact */
import { AdminHubTiles, Loading, Locked, useGuard } from "./Spaces";

export function AdminHome() {
  const guard = useGuard("admin");
  if (guard.loading) return <Loading label="Ouverture de l’administration…" />;
  if (guard.denied) return <Locked space="admin" />;
  return <AdminHubTiles />;
}

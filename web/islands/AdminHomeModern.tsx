/** @jsxImportSource preact */
import { Settings2, Users, Radio, Wifi, Home, Cpu } from "lucide-preact";
import { LiveTile } from "../components/LiveTile";
import { Loading, Locked, useGuard } from "./Spaces";

const ADMIN_SECTIONS = [
  {
    href: "/admin/comptes",
    title: "Comptes",
    description: "Gérer les utilisateurs",
    icon: <Users size={28} />,
  },
  {
    href: "/admin/mqtt",
    title: "Courtier MQTT",
    description: "Test et configuration",
    icon: <Radio size={28} />,
  },
  {
    href: "/admin/wifi",
    title: "Wi-Fi par défaut",
    description: "Secrets chiffrés",
    icon: <Wifi size={28} />,
  },
  {
    href: "/admin/home-assistant",
    title: "Home Assistant",
    description: "Jeton et intégration",
    icon: <Home size={28} />,
  },
  {
    href: "/admin/reglages",
    title: "Réglages",
    description: "Défauts firmware",
    icon: <Settings2 size={28} />,
  },
  {
    href: "/admin/firmwares",
    title: "Firmwares",
    description: "Artefacts OTA",
    icon: <Cpu size={28} />,
  },
];

export function AdminHomeModern() {
  const guard = useGuard("admin");

  if (guard.loading) return <Loading label="Ouverture de l'administration…" />;
  if (guard.denied) return <Locked space="admin" />;

  return (
    <div class="flex flex-col gap-6">
      <div>
        <h2 class="mb-4 text-lg font-semibold">Administration</h2>
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {ADMIN_SECTIONS.map((section) => (
            <LiveTile
              key={section.href}
              title={section.title}
              icon={section.icon}
              href={section.href}
              variant="compact"
            >
              <p class="text-sm text-base-content/65">{section.description}</p>
            </LiveTile>
          ))}
        </div>
      </div>
    </div>
  );
}

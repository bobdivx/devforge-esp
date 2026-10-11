/** @jsxImportSource preact */
import { Home, Zap, Box, FlaskConical, Settings, Menu, X } from "lucide-preact";
import { useState, useEffect } from "preact/hooks";

interface NavItem {
  href: string;
  label: string;
  icon: typeof Home;
  match: string;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/accueil", label: "Accueil", icon: Home, match: "/accueil" },
  { href: "/flotte", label: "Flotte", icon: Zap, match: "/flotte" },
  { href: "/catalogue", label: "Catalogue", icon: Box, match: "/catalogue" },
  { href: "/projets", label: "Projets", icon: FlaskConical, match: "/projets" },
  { href: "/admin", label: "Admin", icon: Settings, match: "/admin" },
];

function getCurrentPath(): string {
  if (typeof window === "undefined") return "";
  return window.location.pathname.replace(/\/$/, "") || "/";
}

export function MobileNav() {
  const [isOpen, setIsOpen] = useState(false);
  const [path, setPath] = useState(getCurrentPath());

  useEffect(() => {
    setPath(getCurrentPath());
  }, []);

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [isOpen]);

  return (
    <>
      <button
        type="button"
        class="btn btn-ghost btn-sm h-10 w-10 min-h-0 rounded-xl p-0 md:hidden"
        onClick={() => setIsOpen(!isOpen)}
        aria-label={isOpen ? "Fermer le menu" : "Ouvrir le menu"}
      >
        {isOpen ? <X size={20} /> : <Menu size={20} />}
      </button>

      {isOpen ? (
        <div
          class="fixed inset-0 z-50 bg-base-300/80 backdrop-blur-sm md:hidden"
          onClick={() => setIsOpen(false)}
        >
          <nav
            class="absolute right-0 top-0 h-full w-64 bg-base-100 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div class="flex h-14 items-center justify-between px-4 border-b border-base-300">
              <span class="font-display font-bold">Menu</span>
              <button
                type="button"
                class="btn btn-ghost btn-sm h-10 w-10 min-h-0 rounded-xl p-0"
                onClick={() => setIsOpen(false)}
                aria-label="Fermer"
              >
                <X size={20} />
              </button>
            </div>
            <div class="flex flex-col gap-1 p-3">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = path.startsWith(item.match);
                return (
                  <a
                    key={item.href}
                    href={item.href}
                    class={`flex items-center gap-3 rounded-xl px-4 py-3 transition-colors ${
                      active
                        ? "bg-teal-soft text-teal font-semibold"
                        : "text-base-content/70 hover:bg-base-200"
                    }`}
                    onClick={() => setIsOpen(false)}
                  >
                    <Icon size={20} />
                    <span>{item.label}</span>
                  </a>
                );
              })}
            </div>
          </nav>
        </div>
      ) : null}
    </>
  );
}

export function MobileBottomNav() {
  const [path, setPath] = useState(getCurrentPath());

  useEffect(() => {
    setPath(getCurrentPath());
  }, []);

  const mainItems = NAV_ITEMS.slice(0, 5);

  return (
    <nav class="fixed bottom-0 left-0 right-0 z-30 border-t border-base-300 bg-base-100/95 backdrop-blur-sm md:hidden safe-area-bottom">
      <div class="grid grid-cols-5 gap-0.5 px-1 py-2">
        {mainItems.map((item) => {
          const Icon = item.icon;
          const active = path.startsWith(item.match);
          return (
            <a
              key={item.href}
              href={item.href}
              class={`flex flex-col items-center gap-1 rounded-lg px-2 py-1.5 text-xs transition-colors ${
                active
                  ? "text-teal font-semibold"
                  : "text-base-content/60"
              }`}
            >
              <Icon size={20} strokeWidth={active ? 2.5 : 2} />
              <span class="truncate">{item.label}</span>
            </a>
          );
        })}
      </div>
    </nav>
  );
}

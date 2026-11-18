/** @jsxImportSource preact */
import { Home, Cpu, Box, FlaskConical, Factory, Settings, Menu, X, Disc } from "lucide-preact";
import { useState, useEffect } from "preact/hooks";
import { MAIN_NAV, navActive, type MainNavItem } from "../lib/spaces";
import { t } from "../i18n";
import { LangSwitch } from "./LangSwitch";

const ICONS: Record<string, typeof Home> = {
  "/accueil": Home,
  "/prod": Factory,
  "/lab": FlaskConical,
  "/appareils": Cpu,
  "/installer/grok-puck": Disc,
  "/catalogue": Box,
  "/admin": Settings,
};

const NAV_ITEMS: (MainNavItem & { icon: typeof Home })[] = MAIN_NAV.map((item) => ({
  ...item,
  icon: ICONS[item.href] ?? Home,
}));

function getCurrentPath(): string {
  if (typeof window === "undefined") return "";
  return window.location.pathname.replace(/\/$/, "") || "/";
}

export function MobileNav() {
  const [isOpen, setIsOpen] = useState(false);
  const [path, setPath] = useState("");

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
        aria-label={isOpen ? t("mobileNav.close_menu") : t("mobileNav.open_menu")}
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
              <span class="font-display font-bold">{t("mobileNav.menu")}</span>
              <button
                type="button"
                class="btn btn-ghost btn-sm h-10 w-10 min-h-0 rounded-xl p-0"
                onClick={() => setIsOpen(false)}
                aria-label={t("common.close")}
              >
                <X size={20} />
              </button>
            </div>
            <div class="flex flex-col gap-1 p-3">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = navActive(item, path);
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
            <div class="mx-3 flex items-center justify-between gap-3 border-t border-base-300 px-4 pt-4 text-sm text-base-content/60">
              <span>{t("layout.language")}</span>
              <LangSwitch />
            </div>
          </nav>
        </div>
      ) : null}
    </>
  );
}

export function MobileBottomNav() {
  const [path, setPath] = useState("");

  useEffect(() => {
    setPath(getCurrentPath());
  }, []);

  const mainItems = NAV_ITEMS;

  return (
    <nav class="fixed bottom-0 left-0 right-0 z-30 border-t border-base-300 bg-base-100/95 backdrop-blur-sm md:hidden safe-area-bottom">
      <div class="flex gap-0.5 overflow-x-hidden px-1 py-2">
        {mainItems.map((item) => {
          const Icon = item.icon;
          const active = navActive(item, path);
          return (
            <a
              key={item.href}
              href={item.href}
              class={`flex min-w-0 flex-1 flex-col items-center gap-1 rounded-lg px-0.5 py-1.5 text-[0.68rem] transition-colors ${
                active
                  ? "text-teal font-semibold"
                  : "text-base-content/60"
              }`}
            >
              <Icon size={18} strokeWidth={active ? 2.5 : 2} />
              <span class="block w-full min-w-0 truncate text-center">{item.label}</span>
            </a>
          );
        })}
      </div>
    </nav>
  );
}

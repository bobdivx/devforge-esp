import "preact";

declare module "preact" {
  namespace JSX {
    interface IntrinsicElements {
      /** Bouton d'installation esp-web-tools (chargé dynamiquement depuis unpkg). */
      "esp-web-install-button": HTMLAttributes<HTMLElement> & { manifest?: string; ref?: unknown };
    }
  }
}

/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { CheckCircle, XCircle, Info, AlertTriangle, X } from "lucide-preact";
import { t } from "../i18n";

export type ToastType = "success" | "error" | "info" | "warning";

export interface Toast {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
  duration?: number;
  /** Action principale (« Flasher », « Voir ») : lien. */
  action?: { label: string; href: string };
}

interface ToastProps {
  toast: Toast;
  onDismiss: (id: string) => void;
}

const ICONS = {
  success: CheckCircle,
  error: XCircle,
  info: Info,
  warning: AlertTriangle,
};

const STYLES = {
  success: "alert-success",
  error: "alert-error",
  info: "alert-info",
  warning: "alert-warning",
};

function ToastItem({ toast, onDismiss }: ToastProps) {
  const [exiting, setExiting] = useState(false);
  const Icon = ICONS[toast.type];

  useEffect(() => {
    if (toast.duration) {
      const timer = setTimeout(() => {
        setExiting(true);
        setTimeout(() => onDismiss(toast.id), 300);
      }, toast.duration);

      return () => clearTimeout(timer);
    }
  }, [toast.id, toast.duration, onDismiss]);

  return (
    <div
      class={`
        alert ${STYLES[toast.type]} shadow-lg
        transition-all duration-300
        ${exiting ? "opacity-0 translate-x-full" : "opacity-100 translate-x-0"}
        motion-safe:animate-[slideIn_0.3s_ease-out]
      `}
    >
      <Icon class="w-5 h-5 flex-shrink-0" />
      <div class="flex-1 min-w-0">
        <h3 class="font-bold">{toast.title}</h3>
        {toast.message && <p class="text-sm">{toast.message}</p>}
      </div>
      {toast.action ? (
        <a class="btn btn-sm rounded-xl" href={toast.action.href}>
          {toast.action.label}
        </a>
      ) : null}
      <button
        onClick={() => {
          setExiting(true);
          setTimeout(() => onDismiss(toast.id), 300);
        }}
        class="btn btn-sm btn-ghost btn-circle"
        aria-label={t("common.close")}
      >
        <X class="w-4 h-4" />
      </button>
    </div>
  );
}

export function ToastContainer() {
  const [toasts, setToasts] = useState<Toast[]>([]);

  useEffect(() => {
    // Écouter les événements toast globaux
    const handleToast = (event: CustomEvent<Toast>) => {
      setToasts((prev) => [...prev, event.detail]);
    };

    window.addEventListener("toast" as any, handleToast);
    return () => window.removeEventListener("toast" as any, handleToast);
  }, []);

  const handleDismiss = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  return (
    <div class="toast toast-end z-50">
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onDismiss={handleDismiss} />
      ))}
    </div>
  );
}

// Helper pour déclencher des toasts
export function showToast(
  type: ToastType,
  title: string,
  message?: string,
  duration = 4000,
  action?: Toast["action"],
) {
  const toast: Toast = {
    id: `toast-${Date.now()}-${Math.random()}`,
    type,
    title,
    message,
    duration,
    action,
  };

  window.dispatchEvent(new CustomEvent("toast", { detail: toast }));
}

// Ajout CSS pour l'animation
export const TOAST_ANIMATION = `
@keyframes slideIn {
  from {
    opacity: 0;
    transform: translateX(100%);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}
`;

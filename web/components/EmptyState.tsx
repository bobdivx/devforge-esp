/** @jsxImportSource preact */
import type { ComponentChildren } from "preact";

export interface EmptyStateProps {
  icon?: ComponentChildren;
  title: string;
  description?: string;
  action?: {
    label: string;
    href?: string;
    onClick?: () => void;
  };
  illustration?: "devices" | "projects" | "search" | "error";
}

const ILLUSTRATIONS = {
  devices: (
    <svg viewBox="0 0 200 150" class="w-48 h-36 mx-auto mb-4 text-base-300">
      <circle cx="100" cy="75" r="40" fill="currentColor" opacity="0.1" />
      <rect x="70" y="45" width="60" height="60" rx="8" fill="currentColor" opacity="0.15" />
      <circle cx="100" cy="75" r="15" fill="currentColor" opacity="0.2" />
      <path d="M100 60 L100 90 M85 75 L115 75" stroke="currentColor" stroke-width="4" stroke-linecap="round" opacity="0.3" />
    </svg>
  ),
  projects: (
    <svg viewBox="0 0 200 150" class="w-48 h-36 mx-auto mb-4 text-base-300">
      <rect x="40" y="40" width="45" height="60" rx="4" fill="currentColor" opacity="0.1" />
      <rect x="95" y="50" width="45" height="50" rx="4" fill="currentColor" opacity="0.15" />
      <rect x="70" y="30" width="45" height="70" rx="4" fill="currentColor" opacity="0.2" />
    </svg>
  ),
  search: (
    <svg viewBox="0 0 200 150" class="w-48 h-36 mx-auto mb-4 text-base-300">
      <circle cx="85" cy="75" r="30" fill="none" stroke="currentColor" stroke-width="6" opacity="0.15" />
      <path d="M105 95 L130 120" stroke="currentColor" stroke-width="6" stroke-linecap="round" opacity="0.15" />
      <text x="100" y="80" text-anchor="middle" font-size="40" fill="currentColor" opacity="0.1">?</text>
    </svg>
  ),
  error: (
    <svg viewBox="0 0 200 150" class="w-48 h-36 mx-auto mb-4 text-error">
      <circle cx="100" cy="75" r="35" fill="currentColor" opacity="0.1" />
      <path d="M100 60 L100 80 M100 90 L100 92" stroke="currentColor" stroke-width="6" stroke-linecap="round" opacity="0.3" />
    </svg>
  ),
};

export function EmptyState({
  icon,
  title,
  description,
  action,
  illustration,
}: EmptyStateProps) {
  return (
    <div class="flex flex-col items-center justify-center py-12 px-4 text-center motion-safe:animate-[fadeIn_0.5s_ease-out]">
      {/* Illustration ou icône */}
      {illustration && ILLUSTRATIONS[illustration]}
      {icon && !illustration && (
        <div class="mb-6 text-base-300">
          {icon}
        </div>
      )}

      {/* Titre */}
      <h3 class="text-xl font-bold text-base-content mb-2">
        {title}
      </h3>

      {/* Description */}
      {description && (
        <p class="text-base-content/60 max-w-md mb-6">
          {description}
        </p>
      )}

      {/* Action */}
      {action && (
        <>
          {action.href ? (
            <a
              href={action.href}
              class="btn btn-primary motion-safe:hover:scale-105 transition-transform"
            >
              {action.label}
            </a>
          ) : (
            <button
              onClick={action.onClick}
              class="btn btn-primary motion-safe:hover:scale-105 transition-transform"
            >
              {action.label}
            </button>
          )}
        </>
      )}
    </div>
  );
}

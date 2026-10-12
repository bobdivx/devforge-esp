/** @jsxImportSource preact */
import { X, Plus } from "lucide-preact";
import type { EspComponent } from "../lib/esp-components";
import type { BoardVariantId } from "../lib/esp-boards";
import { resolveVariant } from "../lib/esp-boards";
import { getComponentShape, genericComponentShape } from "../lib/component-shapes";
import { isInfraId, shortBoardTitle } from "../lib/setup-cards";
import { t } from "../i18n";

interface ConfigurationCardsProps {
  deviceName?: string;
  boardId?: BoardVariantId;
  components: EspComponent[];
  onBoardClick?: () => void;
  onComponentClick?: (component: EspComponent) => void;
  onComponentRemove?: (component: EspComponent) => void;
  onAddComponent?: () => void;
  compact?: boolean;
  /** Mention du bus par composant (« 1-Wire · GPIO4 »). */
  componentNotes?: Record<string, string>;
}

export function ConfigurationCards({
  deviceName,
  boardId,
  components,
  onBoardClick,
  onComponentClick,
  onComponentRemove,
  onAddComponent,
  compact = false,
  componentNotes = {},
}: ConfigurationCardsProps) {
  const board = boardId ? resolveVariant(boardId) : null;

  return (
    <div class={`config-cards ${compact ? "config-cards-compact" : ""}`}>
      <div class="config-cards__scroll">
        {/* Carte ESP */}
        <div
          class={`config-card ${boardId ? "config-card-filled" : "config-card-empty"} ${onBoardClick ? "config-card-clickable" : ""}`}
          onClick={onBoardClick}
        >
          {board ? (
            <div class="config-card__content">
              <div class="config-card__icon">
                <svg viewBox="0 0 80 120" class="w-full h-full">
                  <rect x="10" y="10" width="60" height="100" rx="4" fill="#14171c" stroke="#2c323c" stroke-width="2"/>
                  <rect x="20" y="20" width="40" height="15" rx="1" fill="#c8ccd1" />
                  <text x="40" y="31" text-anchor="middle" fill="#1e293b" font-size="6" font-family="monospace" font-weight="600">
                    {board.modules[0]}
                  </text>
                  <rect x="25" y="40" width="30" height="35" rx="2" fill="#6e747c" />
                  <text x="40" y="60" text-anchor="middle" fill="#e8eaed" font-size="8" font-family="monospace" font-weight="600">
                    {board.family}
                  </text>
                  <rect x="34" y="100" width="12" height="8" rx="1" fill="#d6d3d1" stroke="#78716c"/>
                  <text x="40" y="106" text-anchor="middle" fill="#44403c" font-size="4" font-family="monospace">USB</text>
                </svg>
              </div>
              <div class="config-card__label" title={`${board.title} — ${board.subtitle}`}>
                <div class="config-card__title">{shortBoardTitle(board.title)}</div>
                {deviceName && <div class="config-card__subtitle">{deviceName}</div>}
              </div>
            </div>
          ) : (
            <div class="config-card__content config-card__content-empty">
              <div class="config-card__icon config-card__icon-empty">
                <svg viewBox="0 0 40 40" class="w-full h-full opacity-40">
                  <rect x="5" y="5" width="30" height="30" rx="2" stroke="currentColor" stroke-width="2" fill="none" stroke-dasharray="4 2"/>
                </svg>
              </div>
              <div class="config-card__label">
                <div class="config-card__title">{t("configurationCards.choose_board")}</div>
              </div>
            </div>
          )}
        </div>

        {/* Cartes composants */}
        {/* Wi-Fi, MQTT et bus ne sont jamais des cartes de périphérique. */}
        {components.filter((component) => !isInfraId(component.id)).map((component) => {
          const shape = getComponentShape(component) || genericComponentShape(component);
          const pinCount = component.wires.length;
          
          return (
            <div
              key={component.id}
              class={`config-card config-card-filled ${onComponentClick ? "config-card-clickable" : ""}`}
              onClick={() => onComponentClick?.(component)}
            >
              <div class="config-card__content">
                <div class="config-card__icon">
                  <svg viewBox={`0 0 ${shape.width} ${shape.height}`} class="w-full h-full">
                    <g dangerouslySetInnerHTML={{ __html: shape.render(0, 0, 1) }} />
                  </svg>
                </div>
                <div class="config-card__label">
                  <div class="config-card__title">{component.name}</div>
                  <div class="config-card__subtitle">{pinCount} {t("configurationCards.pin")}{pinCount > 1 ? "s" : ""}</div>
                  {componentNotes[component.id] ? <div class="config-card__bus">{componentNotes[component.id]}</div> : null}
                </div>
                {onComponentRemove && (
                  <button
                    type="button"
                    class="config-card__remove"
                    onClick={(e) => {
                      e.stopPropagation();
                      onComponentRemove(component);
                    }}
                    aria-label={`Retirer ${component.name}`}
                  >
                    <X class="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {/* Carte ajouter composant */}
        {onAddComponent && (
          <div
            class="config-card config-card-add config-card-clickable"
            onClick={onAddComponent}
          >
            <div class="config-card__content config-card__content-empty">
              <div class="config-card__icon config-card__icon-add">
                <Plus class="h-8 w-8" />
              </div>
              <div class="config-card__label">
                <div class="config-card__title">{t("common.add")}</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

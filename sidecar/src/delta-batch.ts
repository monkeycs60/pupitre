import type { AppEvent } from "./events";

type DeltaEvent = Extract<AppEvent, { type: "text-delta" | "reasoning-delta" }>;

export const DELTA_BATCH_MS = 50;

function isDelta(event: AppEvent): event is DeltaEvent {
  return event.type === "text-delta" || event.type === "reasoning-delta";
}

/**
 * Fusionne les fragments contigus de même type reçus dans la même fenêtre :
 * une ligne en base et un message WebSocket toutes les 50 ms par agent, au lieu
 * d'un par fragment. Tout autre événement vide d'abord le fragment en attente,
 * l'ordre du transcript reste donc celui du provider.
 */
export function batchDeltas(persist: (event: AppEvent) => void, windowMs = DELTA_BATCH_MS) {
  let pending: DeltaEvent | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pending === null) return;
    const event = pending;
    pending = null;
    persist(event);
  };

  const push = (event: AppEvent) => {
    if (!isDelta(event)) {
      flush();
      persist(event);
      return;
    }
    if (pending !== null && pending.type !== event.type) flush();
    pending = pending === null ? { type: event.type, text: event.text } : { type: event.type, text: pending.text + event.text };
    timer ??= setTimeout(() => {
      try {
        flush();
      } catch (error) {
        // Une exception levée dans un minuteur arrêterait le sidecar.
        console.error("Écriture d'un fragment de réponse impossible", error);
      }
    }, windowMs);
  };

  return { push, flush };
}

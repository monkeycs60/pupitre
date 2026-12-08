import type { ConversationStore } from "./stores/conversations";
import type { ConversationRunner } from "./runner";

export const RESTART_RESUME_DELAY_MS = 60_000;
export const RESTART_RESUME_WINDOW_MS = 3 * 60 * 60 * 1000;
export const RESTART_RESUME_LIMIT = 5;
export const RESTART_RESUME_MESSAGE = "[Reprise automatique] Pupitre a redémarré pendant ton tour et l'a coupé. "
  + "Reprends la tâche là où tu t'es arrêté : vérifie d'abord ce qui est déjà fait (fichiers, commandes, Git) "
  + "et ne refais rien en double.";

export interface RestartResumeDeps {
  conversations: Pick<ConversationStore, "listRestartInterruptions" | "latestStatus">;
  runner: Pick<ConversationRunner, "runTurn" | "activity">;
  now?: () => number;
  log?: (message: string) => void;
}

export class RestartResume {
  private readonly now: () => number;
  private readonly log: (message: string) => void;

  constructor(private readonly deps: RestartResumeDeps) {
    this.now = deps.now ?? Date.now;
    this.log = deps.log ?? ((message) => console.log(message));
  }

  schedule(delayMs = RESTART_RESUME_DELAY_MS): void {
    setTimeout(() => this.resumeNow(), delayMs).unref?.();
  }

  resumeNow(): string[] {
    const since = new Date(this.now() - RESTART_RESUME_WINDOW_MS).toISOString();
    const resumed: string[] = [];
    for (const interruption of this.deps.conversations.listRestartInterruptions(since, RESTART_RESUME_LIMIT)) {
      if (this.deps.runner.activity.isBusy(interruption.conversationId)) continue;
      if (this.deps.conversations.latestStatus(interruption.conversationId)?.id !== interruption.statusId) continue;
      resumed.push(interruption.conversationId);
      void this.deps.runner.runTurn(interruption.conversationId, RESTART_RESUME_MESSAGE, [], [], { autoResume: true })
        .catch((error) => console.error("Reprise automatique impossible", error));
    }
    if (resumed.length > 0) this.log(`reprise automatique de ${resumed.length} tour(s) coupé(s) par le redémarrage`);
    return resumed;
  }
}

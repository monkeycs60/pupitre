// Schéma unifié : la SEULE surface que le frontend et le stockage connaissent.
export type AppEvent =
  | { type: "session"; provider: Provider; cliSessionId: string; model: string }
  | {
      type: "user-message";
      text: string;
      images: string[];
      /** Fichiers joints non-image (et images pour les anciens clients). */
      attachments?: MediaAttachment[];
      /** Précision injectée dans le tour actif, pas début d'un nouveau tour. */
      steering?: boolean;
      /** Précision mise en file par le provider, traitée après l'étape en cours du même tour. */
      queued?: boolean;
      /** Envoyé depuis claude.ai ou l'app mobile Claude (Remote Control). */
      remote?: boolean;
      /** Consigne écrite par Pupitre pour que l'agent parle le premier ; l'interface ne l'affiche pas. */
      kickoff?: boolean;
      /** Relance écrite par Pupitre après un redémarrage qui a coupé le tour précédent. */
      autoResume?: boolean;
    }
  | { type: "text-delta"; text: string }
  | { type: "text-final"; text: string }
  /** Un hook Stop a renvoyé la réponse précédente du tour : le texte suivant la remplace. */
  | { type: "reply-superseded"; reason: string }
  /** Réflexion du modèle, fusionnée à la compaction et relisible sous le tour. */
  | { type: "reasoning-delta"; text: string }
  /** Phase brute annoncée par le provider (ReasonX : starting, implementing…). */
  | { type: "turn-phase"; phase: string }
  /** Notification d'une tâche lancée en arrière-plan par l'agent (Claude : `system/task_notification`). */
  | { type: "background-task"; status: string; summary: string }
  | { type: "tool-start"; toolId: string; toolName: string; input: unknown }
  | {
      type: "tool-end";
      toolId: string;
      output: string;
      images: string[];
      /** L'outil a échoué (code de sortie non nul, erreur signalée par le provider). */
      isError?: boolean;
      /** Blocs image transitoires du provider, importés avant persistance. */
      inlineImages?: Array<{ mediaType: string; data: string }>;
    }
  | {
      type: "turn-timing";
      phase: "started" | "first-response" | "completed";
      startedAt: string;
      firstResponseAt?: string;
      completedAt?: string;
    }
  | {
      type: "usage";
      inputTokens: number;
      outputTokens: number;
      /** Coût du tour en dollars au tarif API, tel que le CLI Claude l'annonce. */
      costUsd?: number;
      /** Snapshot du contexte courant, distinct de l'usage facturé cumulé. */
      contextTokens?: number;
      contextWindowTokens?: number;
    }
  // Introspection de quota native du provider (payload brut, interprété par le
  // QuotaTracker — cf. M2 phase C).
  | { type: "rate-limit"; provider: Provider; payload: unknown }
  // Référence à une sous-tâche déléguée, appendée à la conversation PARENTE au
  // lancement : l'UI s'en sert pour afficher la carte de sub-agent et pour
  // s'abonner au flux de la subtask (/ws?conversation=<subtaskId>).
  | { type: "subtask-ref"; subtaskId: string; provider: Provider; model: string; label?: string }
  | { type: "side-question"; questionId: string; question: string; answer: string; createdAt: string; duringTurn?: boolean }
  | {
      type: "fork-ref";
      role: "source" | "copy";
      conversationId: string;
      label: string;
      branch: string | null;
      createdAt: string;
    }
  // Snapshot du débrief dans l'event append-only : le replay UI ne dépend pas
  // d'une seconde requête et la table `debriefs` reste la source versionnée.
  | {
      type: "debrief-ref";
      debriefId: string;
      eventIdFrom: number;
      eventIdTo: number;
      contentMd: string;
      createdAt: string;
    }
  | {
      type: "session-summary-ref";
      summaryId: string;
      eventIdFrom: number;
      eventIdTo: number;
      contentMd: string;
      createdAt: string;
    }
  | {
      type: "code-excerpt";
      excerptId: string;
      path: string;
      /** Fichier cité sur le disque ; absent des extraits publiés avant son ajout. */
      absolutePath?: string;
      title: string;
      explanation: string;
      content: string;
      startLine: number;
      endLine: number;
      highlights: Array<{ startLine: number; endLine: number }>;
      sha256: string;
      createdAt: string;
    }
  | {
      type: "html-document-ref";
      documentId: string;
      title: string;
      summary?: string;
      kind?: "html";
      mimeType?: "text/html";
      originalName?: string;
      sizeBytes: number;
      createdAt: string;
      expiresAt: string | null;
    }
  | {
      type: "document-ref";
      documentId: string;
      title: string;
      summary?: string;
      kind: "html" | "pdf" | "csv" | "tsv" | "xlsx" | "docx" | "markdown" | "text" | "json";
      mimeType: string;
      originalName: string;
      sizeBytes: number;
      createdAt: string;
      expiresAt: string | null;
    }
  | {
      type: "test-inventory-ref";
      inventoryId: string;
      scopes: TestScopeEvent[];
      createdAt: string;
    }
  | {
      type: "test-scope-started";
      inventoryId: string;
      scopeId: string;
      subtaskId: string;
      startedAt: string;
    }
  | {
      type: "test-scope-result";
      inventoryId: string;
      scopeId: string;
      status: "passed" | "failed";
      evidenceMd: string;
      images: string[];
      completedAt: string;
      error?: string;
    }
  /** Titre et résumé régénérés après un tour : la sidebar se met à jour. */
  | {
      type: "conversation-digest";
      title: string;
      summary: string;
    }
  | { type: "status"; state: "running" | "done" | "error"; error?: string };

export interface TestScopeEvent {
  id: string;
  title: string;
  description: string;
  methods: Array<{
    kind: "unit" | "browser" | "manual";
    label: string;
    instructions: string;
  }>;
  status: "pending" | "running" | "passed" | "failed";
  subtaskId: string | null;
  evidenceMd: string | null;
  images: string[];
  error: string | null;
}

// Un événement persisté porte l'id (rowid) de sa ligne : c'est la clé de dédup
// entre le replay HTTP et le flux WS côté UI.
export type StoredEvent = AppEvent & { id: number; createdAt?: string };

export const PROVIDERS = ["claude", "codex", "grok", "reasonix"] as const;
export type Provider = (typeof PROVIDERS)[number];

export function isProvider(value: unknown): value is Provider {
  return value === "claude" || value === "codex" || value === "grok" || value === "reasonix";
}

export interface MediaAttachment {
  name: string;
  originalName: string;
  mimeType: string;
  size: number;
}

export function parseJsonlLine(line: string): Record<string, unknown> | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const v = JSON.parse(trimmed);
    return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const INTERRUPTED_BY_RESTART = "interrompu (sidecar redémarré)";

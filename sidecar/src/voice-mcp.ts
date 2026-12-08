import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { agentNickname, type VoiceAgentLaunch, type VoiceAgentStatus, type VoiceAgentView } from "./voice-agents";
import { PROVIDERS } from "./events";
import { EFFORTS_BY_PROVIDER, MODELS_BY_PROVIDER, SPEEDS } from "./provider-options";

export const VOICE_TOOLS = ["launch_agent", "list_agents", "message_agent", "stop_agent"] as const;

const ALWAYS_LOADED = { "anthropic/alwaysLoad": true };

interface VoiceToolContext {
  callId: () => string;
  baseUrl: () => string;
}

function reply(text: string, isError = false) {
  return { content: [{ type: "text" as const, text }], ...(isError ? { isError: true } : {}) };
}

const ORIGINS: Record<VoiceAgentView["origin"], string> = {
  created: "Créée par Noémie",
  resumed: "Reprise par Noémie",
  followed: "En cours au début de l’appel",
};

function named(agent: Pick<VoiceAgentView, "title" | "projectName">): string {
  const nickname = agentNickname(agent.title);
  return `l’agent ${nickname}${nickname === agent.title ? "" : `, tâche « ${agent.title} »`} (${agent.projectName})`;
}

function describe(agent: VoiceAgentView): string {
  return `${ORIGINS[agent.origin]} : ${named(agent)}, agent_id ${agent.conversationId}, état ${agent.state}${agent.answer ? ` : ${agent.answer}` : ""}`;
}

const UNREAD_STATES: Record<Exclude<VoiceAgentView["state"], "running">, string> = {
  question: "attend une réponse de l'utilisateur",
  done: "terminée",
  error: "en échec",
  stopped: "arrêtée",
};

function describeStatus(agent: VoiceAgentStatus): string {
  const state = agent.state === "running" ? `En cours${agent.tool ? ` (outil ${agent.tool})` : ""}` : `Non lue, ${UNREAD_STATES[agent.state]}`;
  const origin = agent.origin ? `, ${ORIGINS[agent.origin]}` : "";
  const last = agent.answer ? ` : ${agent.answer}` : agent.request ? ` ; demande : ${agent.request}` : "";
  return `${state} : ${named(agent)}, agent_id ${agent.conversationId}${origin}${last}`;
}

export function registerVoiceTools(server: McpServer, context: VoiceToolContext) {
  const call = async <T>(action: string, body: Record<string, unknown>): Promise<T> => {
    const response = await fetch(`${context.baseUrl()}/api/voice/agents/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...body, callId: context.callId() }),
    });
    const result = await response.json() as T & { error?: string };
    if (!response.ok) throw new Error(result.error ?? `erreur ${response.status}`);
    return result;
  };
  const guarded = async (run: () => Promise<string>) => {
    try {
      return reply(await run());
    } catch (error) {
      return reply(error instanceof Error ? error.message : String(error), true);
    }
  };

  server.registerTool("launch_agent", {
    title: "Lancer un agent dans un projet",
    _meta: ALWAYS_LOADED,
    description: "Lance tout de suite un agent dans un projet Pupitre, dès que l'utilisateur demande de lancer un agent ou de confier une tâche, sans lui faire confirmer. Une seule question avant, et seulement en cas de vraie ambiguïté : demande pas comprise, projet ou tâche pas clairs. Réglages par défaut : Claude, Opus 5.5, effort xhigh, quels que soient ceux du projet ; ne transmets provider, model, effort ou speed que si l'utilisateur les dicte. Un modèle seul détermine son provider. Plusieurs agents demandés : un appel par agent.",
    inputSchema: {
      project: z.string().min(1).describe("Nom du projet, même approximatif."),
      title: z.string().min(1).max(80).describe("Titre court de la conversation, d'où vient le surnom de l'agent."),
      instruction: z.string().min(1).describe("Consigne complète, compréhensible sans l'appel : but, faits utiles, critère de fin."),
      provider: z.enum(PROVIDERS).optional().describe("Provider dicté ; sinon déduit du modèle, ou Claude."),
      model: z.enum(Object.values(MODELS_BY_PROVIDER).flat()).optional().describe(`Modèle dicté, identifiant exact. Catalogue par provider : ${JSON.stringify(MODELS_BY_PROVIDER)}. Omettre pour Opus 5.5.`),
      effort: z.enum([...new Set(Object.values(EFFORTS_BY_PROVIDER).flat())]).optional().describe(`Effort dicté. Efforts par provider : ${JSON.stringify(EFFORTS_BY_PROVIDER)}. Omettre pour xhigh.`),
      speed: z.enum(SPEEDS).optional().describe("Vitesse dictée : standard ou fast ; fast est réservé à Codex. Omettre pour standard."),
    },
  }, (args) => guarded(async () => {
    const agent = await call<VoiceAgentLaunch>("launch", args);
    const speed = agent.provider === "codex" ? `, vitesse ${agent.speed}` : "";
    return `Lancé : ${describe(agent)}. Réglages : provider ${agent.provider}, modèle ${agent.model}, effort ${agent.effort}${speed}. Annonce en une phrase ce qui est parti, avec le surnom de l'agent et ces réglages, sans demander de confirmation.`;
  }));
  server.registerTool("list_agents", {
    title: "Où en sont les agents",
    _meta: ALWAYS_LOADED,
    description: "État réel de Pupitre, tous projets, lancées avant ou pendant l’appel : les conversations en cours, puis les non lues (la pastille de la barre latérale), avec leur état et leur dernier message. Les conversations terminées et déjà lues n’y figurent pas. À appeler pour « qu’est-ce qui est fini ? » ou « où en sont les agents ? ».",
    inputSchema: {},
  }, () => guarded(async () => {
    const agents = await call<VoiceAgentStatus[]>("list", {});
    return agents.length === 0 ? "Aucune conversation en cours ni non lue dans Pupitre." : agents.map(describeStatus).join("\n");
  }));
  server.registerTool("message_agent", {
    title: "Écrire à un agent",
    _meta: ALWAYS_LOADED,
    description: "Transmet à toute conversation Pupitre existante ce que l'utilisateur vient de lui répondre ou de lui demander. La conversation rejoint le suivi de cet appel comme « Reprise par Noémie ». Jamais de ta propre initiative.",
    inputSchema: { agent_id: z.string().min(1), message: z.string().min(1) },
  }, (args) => guarded(async () => `Transmis à ${describe(await call<VoiceAgentView>("message", { agentId: args.agent_id, message: args.message }))}`));
  server.registerTool("stop_agent", {
    title: "Arrêter un agent",
    _meta: ALWAYS_LOADED,
    description: "Interrompt un agent lancé par la voix, quand l'utilisateur le demande.",
    inputSchema: { agent_id: z.string().min(1) },
  }, (args) => guarded(async () => `Arrêté : ${describe(await call<VoiceAgentView>("stop", { agentId: args.agent_id }))}`));
}

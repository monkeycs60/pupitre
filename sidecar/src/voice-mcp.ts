import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { VoiceAgentView } from "./voice-agents";

export const VOICE_TOOLS = ["prepare_agent", "launch_agent", "list_agents", "message_agent", "stop_agent"] as const;

interface VoiceToolContext {
  callId: () => string;
  baseUrl: () => string;
}

function reply(text: string, isError = false) {
  return { content: [{ type: "text" as const, text }], ...(isError ? { isError: true } : {}) };
}

function describe(agent: VoiceAgentView): string {
  return `${agent.title} (${agent.projectName}), agent_id ${agent.conversationId}, état ${agent.state}${agent.answer ? ` : ${agent.answer}` : ""}`;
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

  server.registerTool("prepare_agent", {
    title: "Préparer un agent dans un projet",
    description: "Prépare un agent dans un autre projet Pupitre, sans le lancer. Redis ensuite la demande à Clément en une phrase et demande-lui « oui ? » avant launch_agent.",
    inputSchema: {
      project: z.string().min(1).describe("Nom du projet, même approximatif."),
      title: z.string().min(1).max(80).describe("Titre court de la conversation."),
      instruction: z.string().min(1).describe("Consigne complète, compréhensible sans l'appel : but, faits utiles, critère de fin."),
    },
  }, (args) => guarded(async () => {
    const draft = await call<{ draftId: string; project: string; title: string }>("prepare", args);
    return `Prêt, pas lancé : « ${draft.title} » dans ${draft.project}, draft_id ${draft.draftId}. Redis la demande en une phrase et attends le oui de Clément.`;
  }));
  server.registerTool("launch_agent", {
    title: "Lancer l'agent préparé",
    description: "Lance un agent préparé, seulement après le oui parlé de Clément. Refusé tant qu'il n'a pas répondu.",
    inputSchema: { draft_id: z.string().min(1) },
  }, (args) => guarded(async () => `Lancé : ${describe(await call<VoiceAgentView>("launch", { draftId: args.draft_id }))}`));
  server.registerTool("list_agents", {
    title: "Où en sont les agents",
    description: "Liste les agents lancés par la voix depuis 48 h, avec leur état et leur dernier message.",
    inputSchema: {},
  }, () => guarded(async () => {
    const agents = await call<VoiceAgentView[]>("list", {});
    return agents.length === 0 ? "Aucun agent lancé par la voix." : agents.map(describe).join("\n");
  }));
  server.registerTool("message_agent", {
    title: "Écrire à un agent",
    description: "Transmet à un agent lancé par la voix ce que Clément vient de lui répondre ou de lui demander. Jamais de ta propre initiative.",
    inputSchema: { agent_id: z.string().min(1), message: z.string().min(1) },
  }, (args) => guarded(async () => `Transmis à ${describe(await call<VoiceAgentView>("message", { agentId: args.agent_id, message: args.message }))}`));
  server.registerTool("stop_agent", {
    title: "Arrêter un agent",
    description: "Interrompt un agent lancé par la voix, quand Clément le demande.",
    inputSchema: { agent_id: z.string().min(1) },
  }, (args) => guarded(async () => `Arrêté : ${describe(await call<VoiceAgentView>("stop", { agentId: args.agent_id }))}`));
}

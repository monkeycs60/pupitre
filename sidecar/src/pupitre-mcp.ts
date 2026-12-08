#!/usr/bin/env bun
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { defaultPort, readInstance } from "./instance";
import { PUPITRE_UI_CATALOG } from "./pupitre-ui-catalog";
import { registerVoiceTools } from "./voice-mcp";
import { describeImages, findImages } from "./image-search";

function numberFromEnv(key: string, fallback: number): number {
  const value = Number(process.env[key]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function envConversationId(explicit?: string): string {
  const id = explicit ?? process.env.PUPITRE_CONVERSATION_ID;
  if (!id) throw new Error("conversation Pupitre inconnue");
  return id;
}

function envBaseUrl(): string {
  return `http://127.0.0.1:${numberFromEnv("PUPITRE_PORT", defaultPort(readInstance().name))}`;
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const body = await response.json() as { error?: string };
    return `${response.status} ${body.error ?? ""}`.trim();
  } catch {
    return String(response.status);
  }
}

function text(value: string, isError = false) {
  return { content: [{ type: "text" as const, text: value }], ...(isError ? { isError } : {}) };
}

interface ConversationBrief {
  id?: string;
  title: string;
  summary: string;
  debrief: string | null;
  exchanges: Array<{ role: string; text: string; attachments?: string[] }>;
  images?: Array<{ name: string; label: string }>;
}

type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

function renderConversationBrief(brief: ConversationBrief, origin?: string): string {
  const lines = [`# ${brief.title}`, ""];
  if (origin) lines.push(`Conversation lue sur ${origin}.`, "");
  if (brief.summary.trim()) lines.push(brief.summary, "");
  if (brief.debrief) lines.push("## Dernier débrief", brief.debrief, "");
  lines.push("## Derniers échanges");
  for (const exchange of brief.exchanges) {
    const attachments = exchange.attachments?.length ? ` (pièces jointes : ${exchange.attachments.join(", ")})` : "";
    lines.push(`**${exchange.role}** : ${exchange.text}${attachments}`, "");
  }
  return lines.join("\n").trim();
}

interface ConversationMatch {
  id: string;
  title: string;
  project_name: string;
  updated_at: string;
  origin?: string;
}

interface ConversationSource {
  prefix: string;
  origin?: string;
}

const FULL_DISCUSSION_MAX = 120_000;
const MAX_CONVERSATION_IMAGES = 6;
const MAX_CONVERSATION_IMAGE_BYTES = 3_750_000;

async function remoteFailure(origin: string, response: Response): Promise<string> {
  const message = await errorMessage(response);
  return response.status === 502 ? message : `${origin} : ${message}`;
}

async function withConversationImages(
  conversationUrl: string,
  images: Array<{ name: string; label: string }>,
  body: string,
): Promise<{ content: ToolContent[] }> {
  const content: ToolContent[] = [];
  const joined: string[] = [];
  const missing: string[] = [];
  for (const image of images.slice(-MAX_CONVERSATION_IMAGES)) {
    const response = await fetch(`${conversationUrl}/media/${encodeURIComponent(image.name)}`).catch(() => null);
    const mimeType = response?.headers.get("content-type")?.split(";", 1)[0]?.trim() ?? "";
    if (!response?.ok || !mimeType.startsWith("image/")) {
      missing.push(`${image.label} (indisponible)`);
      continue;
    }
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > MAX_CONVERSATION_IMAGE_BYTES) {
      missing.push(`${image.label} (trop lourde)`);
      continue;
    }
    content.push({ type: "image", data: Buffer.from(bytes).toString("base64"), mimeType });
    joined.push(image.label);
  }
  const notes: string[] = [];
  if (joined.length > 0) notes.push(`Photos jointes ci-dessous, de la plus ancienne à la plus récente : ${joined.join(", ")}.`);
  if (images.length > MAX_CONVERSATION_IMAGES) {
    notes.push(`${images.length - MAX_CONVERSATION_IMAGES} photos plus anciennes ne sont pas jointes.`);
  }
  if (missing.length > 0) notes.push(`Photos non jointes : ${missing.join(", ")}.`);
  const textBody = notes.length > 0 ? `${body}\n\n${notes.join("\n")}` : body;
  return { content: [{ type: "text", text: textBody }, ...content] };
}

function truncatedDiscussion(contentMd: string, origin?: string): string {
  const body = contentMd.length > FULL_DISCUSSION_MAX
    ? `[Début tronqué : ${contentMd.length - FULL_DISCUSSION_MAX} caractères omis]\n\n${contentMd.slice(-FULL_DISCUSSION_MAX)}`
    : contentMd;
  return origin ? `Conversation lue sur ${origin}.\n\n${body}` : body;
}


const run = promisify(execFile);

async function git(repository: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await run("git", ["-C", repository, ...args], { maxBuffer: 10 * 1024 * 1024 });
    return stdout.trim();
  } catch (error) {
    const failure = error as { stderr?: string; message?: string };
    throw new Error((failure.stderr || failure.message || String(error)).trim());
  }
}

export async function commitPaths(args: {
  repository: string; paths: string[]; message: string; push?: boolean;
}): Promise<string> {
  await git(args.repository, ["add", "--", ...args.paths]);
  await git(args.repository, ["commit", "-m", args.message, "--", ...args.paths]);
  const summary = await git(args.repository, ["log", "-1", "--format=%h %s"]);
  if (!args.push) return `Commit créé : ${summary}.`;
  await git(args.repository, ["push"]);
  return `Commit créé et poussé : ${summary}.`;
}

const DESCRIPTION =
  "Publie dans le fil Pupitre un document que tu as créé. Formats : HTML, PDF, CSV, TSV, XLSX, DOCX, Markdown, TXT et JSON. "
  + "Utilise cet outil pour livrer un plan, un audit, un brainstorming, une approche "
  + "ou tout contenu visuel riche qui serait pénible en long Markdown. "
  + "Un rapport se publie en Markdown (.md), rendu nativement par Pupitre au thème de l'app : "
  + "titre `#` qui dit le résultat, une phrase de contexte, le verdict en encadré `> [!TIP] Verdict` "
  + "(TIP bon, WARNING mitigé, CAUTION mauvais, NOTE neutre), puis les preuves en blocs ```pupitre-ui "
  + "(stats, chart, compare, list), tableaux et schémas Mermaid, une section `##` par idée, la méthode et les données brutes "
  + "repliées dans <details><summary>Méthode</summary> … </details> (lignes vides autour du contenu). "
  + "Captures PNG, JPEG, WebP et vidéos MP4 ou WebM : `![Après](media/apres.mp4 \"légende\")`, chemin relatif au .md ou absolu, "
  + "dans le projet ou le dossier temporaire ; Pupitre les importe à la publication (10 Mo par image, 40 Mo par vidéo). "
  + "Deux médias seuls sur une ligne s'affichent côte à côte, l'avant à gauche. "
  + "Le HTML autonome reste pour une mise en page que le Markdown ne permet pas. Le fichier doit "
  + "respecter une limite de 2 Mio pour les formats texte et 10 Mio pour PDF/Office, et être situé dans le projet courant ou dans le dossier "
  + "temporaire de l’OS. Pupitre l’affiche dans un aperçu "
  + "sandboxé, l’indexe, génère sa miniature et le conserve jusqu’à suppression explicite. "
  + "Passe delete_source=true pour supprimer l’original uniquement s’il est temporaire. "
  + "Un rapport sur un changement d'interface montre le parcours avant et après en vidéo MP4, en plus des captures (recette : skill agent-browser). "
  + "Dans un HTML, intègre chaque capture ou vidéo en data: URI base64 dans une balise <img> ou <video> : "
  + "Pupitre l’agrandit au clic et fait défiler tous les médias du document. L’aperçu bloque les médias chargés depuis une URL ; "
  + "une vidéo blob: ou un dessin dans un <canvas> ne s’agrandit pas.";

export const MAISON_INSTRUCTION =
  "Mémoire de l'utilisateur, sa Maison : read_maison_profile lit sa fiche (prénom, travail, outils, préférences) quand une préférence personnelle compte pour la tâche. "
  + "Hors de la Maison, un fait durable sur lui appris dans la conversation et qui dépasse ce projet "
  + "(préférence générale, personne, échéance, outil, décision) se confie à la Maison avec l'outil note_maison, "
  + "puis se signale en une ligne dans la réponse, avant les blocs TODO et FOLLOW-UP. Jamais un fait sur le code du projet, jamais un secret. "
  + "Pendant un travail sans l'utilisateur (routine, revue), un fait douteux de sa mémoire devient une question avec ask_maison_questions.";

export interface PupitreServerContext {
  conversationId: string;
  port: number;
  voiceCall?: boolean;
}

export function createPupitreServer(context: PupitreServerContext | null = null): McpServer {
  const conversationId = (explicit?: string) => context ? explicit ?? context.conversationId : envConversationId(explicit);
  const baseUrl = () => context ? `http://127.0.0.1:${context.port}` : envBaseUrl();
  const server = new McpServer(
    { name: "pupitre", version: "0.1.0" },
    { instructions: `Publie les documents et les passages de code expliqués comme artefacts natifs de la conversation.\n\n${MAISON_INSTRUCTION}\n\n${PUPITRE_UI_CATALOG}` },
  );
  if (context?.voiceCall) registerVoiceTools(server, { callId: () => conversationId(), baseUrl });
  const inputSchema = {
    path: z.string().describe("Chemin absolu du fichier à publier."),
    title: z.string().min(1).max(160).describe("Titre court affiché dans le fil."),
    summary: z.string().max(500).optional().describe("Résumé optionnel d’une phrase."),
    delete_source: z.boolean().optional().default(true).describe(
      "Supprime l’original après import seulement s’il est dans le dossier temporaire de l’OS.",
    ),
    conversation_id: z.string().optional().describe(
      "Conversation cible. À omettre normalement : Pupitre l’injecte dans l’environnement.",
    ),
  };
  const publish = async (args: {
    path: string; title: string; summary?: string; delete_source?: boolean; conversation_id?: string;
  }) => {
    try {
      const id = conversationId(args.conversation_id);
      const response = await fetch(`${baseUrl()}/api/conversations/${encodeURIComponent(id)}/documents`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          path: args.path, title: args.title, summary: args.summary ?? null,
          deleteSource: args.delete_source ?? true,
        }),
      });
      if (response.status !== 201) throw new Error(await errorMessage(response));
      const document = await response.json() as {
        id: string; title: string; kind: string; expiresAt: string | null;
      };
      const kind = document.kind ?? (args.path.toLowerCase().endsWith(".pdf") ? "pdf" : "html");
      return text(`Document ${kind.toUpperCase()} publié et conservé dans Pupitre : ${document.title} (${document.id}).`);
    } catch (error) {
      return text(`Publication impossible : ${error instanceof Error ? error.message : String(error)}`, true);
    }
  };
  server.registerTool("publish_document", {
    title: "Publier un document HTML ou PDF",
    description: DESCRIPTION,
    inputSchema,
  }, publish);
  // Alias conservé pour les conversations démarrées avant l'ajout du PDF.
  server.registerTool("publish_html_document", {
    title: "Publier un document HTML",
    description: DESCRIPTION,
    inputSchema,
  }, publish);
  server.registerTool("find_image", {
    title: "Trouver une image vérifiée",
    description: "Cherche des images réelles pour un composant ```pupitre-ui : couvertures de livres (Goodreads, Apple Livres, Open Library), affiches de films et séries (IMDb), jaquettes et captures de jeux (Steam), boîtes de jeux de société, lieux (Wikipédia, OpenStreetMap), objets (iFixit, codes-barres), aperçus de dépôts GitHub, vignettes Wikipédia pour le reste. Chaque URL rendue a répondu en image : reprends-la telle quelle, ne l'invente jamais. Un appel par élément ; sans résultat, omets l'image.",
    inputSchema: {
      query: z.string().min(2).max(200).describe("Titre et auteur, nom du jeu, ISBN ou sujet Wikipédia."),
      kind: z.enum(["book", "film", "game", "boardgame", "place", "product", "repo", "any"]).optional().default("any").describe("book : couverture, édition française d'abord ; film : affiche d'un film ou d'une série ; game : jaquette ; boardgame : boîte d'un jeu de société ; place : photo d'un lieu ; product : photo d'un objet, marque et modèle dans la requête ; repo : aperçu GitHub d'un dépôt (owner/nom) pour une bibliothèque ou un framework ; any : Wikipédia seul."),
      lang: z.enum(["fr", "en"]).optional().default("fr"),
      limit: z.number().int().min(1).max(5).optional().default(3),
      screenshots: z.boolean().optional().default(false).describe("Pour un jeu Steam : ajoute jusqu'à six captures, pour une gallery."),
    },
  }, async (args: { query: string; kind?: "book" | "film" | "game" | "boardgame" | "place" | "product" | "repo" | "any"; lang?: "fr" | "en"; limit?: number; screenshots?: boolean }) => {
    const found = await findImages(args.query, args);
    return text(describeImages(args.query, found), found.results.length === 0 && found.errors.length > 0);
  });
  server.registerTool("publish_code", {
    title: "Citer et expliquer un passage de code",
    description: "Publie un lecteur de code natif dans la conversation : fichier complet conservé, numéros de ligne, coloration syntaxique, passage ciblé et surligné. "
      + "Lis le fichier et vérifie ses lignes avant de publier. Un appel par passage à expliquer. Cite le code qui charge les secrets, jamais leurs valeurs.",
    inputSchema: {
      path: z.string().min(1).describe("Chemin absolu ou relatif au workspace de la conversation. Les worktrees de dépôts de la conversation sont acceptés, y compris via leur emplacement dans le monorepo (`apps/hapigator/...`)."),
      start_line: z.number().int().positive().describe("Première ligne du passage, inclusive, à partir de 1."),
      end_line: z.number().int().positive().describe("Dernière ligne du passage, inclusive."),
      title: z.string().min(1).max(160).describe("Titre court expliquant le rôle du passage."),
      explanation: z.string().min(1).max(4000).describe("Explication du code et de son lien avec la demande ou les changements."),
      highlights: z.array(z.object({ start_line: z.number().int().positive(), end_line: z.number().int().positive() }))
        .min(1).max(30).optional().describe("Lignes clés à surligner dans le passage. Par défaut : tout le passage."),
      conversation_id: z.string().optional(),
    },
  }, async (args) => {
    const timeoutMs = numberFromEnv("PUPITRE_PUBLISH_CODE_TIMEOUT_MS", 45_000);
    try {
      const response = await fetch(`${baseUrl()}/api/conversations/${encodeURIComponent(conversationId(args.conversation_id))}/code-excerpts`, {
        method: "POST", headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({ path: args.path, title: args.title, explanation: args.explanation,
          startLine: args.start_line, endLine: args.end_line,
          highlights: args.highlights?.map((range) => ({ startLine: range.start_line, endLine: range.end_line })),
        }),
      });
      if (response.status !== 201) throw new Error(await errorMessage(response));
      const excerpt = await response.json() as { path: string; startLine: number; endLine: number };
      return text(`Passage publié dans Pupitre : ${excerpt.path}, lignes ${excerpt.startLine}–${excerpt.endLine}.`);
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError") {
        return text(`Publication du code impossible : Pupitre n’a pas répondu en ${Math.round(timeoutMs / 1000)} s. Ne relance pas l’outil : `
          + "cite le passage directement dans ta réponse (chemin, lignes et extrait en bloc de code) et signale que la publication a échoué.", true);
      }
      return text(`Publication du code impossible : ${error instanceof Error ? error.message : String(error)}`, true);
    }
  });
  server.registerTool("launch_project_command", {
    description: "Lance une commande nommée du projet courant dans le répertoire de la conversation et renvoie son état : `url` (le front), `urls` (adresses relevées dans la sortie, front en tête, `live` si le port écoute), `running`, `already_running` et les derniers logs. Attend jusqu’à 15 s qu’une adresse écoute. Une commande déjà lancée n’est pas relancée : son état est renvoyé tel quel.",
    inputSchema: { name: z.string() },
  }, async ({ name }: { name: string }) => {
    try {
      const launched = await fetch(`${baseUrl()}/api/conversations/${encodeURIComponent(conversationId())}/launch-command`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
      if (!launched.ok) throw new Error(await errorMessage(launched));
      return text(JSON.stringify(await launched.json()));
    } catch (error) { return text(String(error), true); }
  });
  server.registerTool("read_sibling_conversation", {
    title: "Lire une conversation Pupitre liée",
    description: "Rend le titre, le résumé, le dernier débrief et les derniers échanges d’une autre conversation Pupitre liée au ticket courant, "
      + "suivis des six dernières photos qui y sont jointes.",
    inputSchema: {
      conversation_id: z.string().describe("Id de la conversation à lire."),
    },
  }, async (args: { conversation_id: string }) => {
    try {
      const source = conversationId();
      const url = new URL(`${baseUrl()}/api/conversations/${encodeURIComponent(args.conversation_id)}/brief`);
      url.searchParams.set("source", source);
      const response = await fetch(url);
      if (!response.ok) throw new Error(await errorMessage(response));
      const brief = await response.json() as ConversationBrief;
      return await withConversationImages(
        `${baseUrl()}/api/conversations/${encodeURIComponent(args.conversation_id)}`,
        brief.images ?? [],
        renderConversationBrief(brief),
      );
    } catch (error) {
      return text(`Lecture impossible : ${error instanceof Error ? error.message : String(error)}`, true);
    }
  });
  server.registerTool("read_conversation", {
    title: "Lire une conversation Pupitre",
    description: "Lit n’importe quelle conversation Pupitre, tous projets confondus, désignée par son id ou par son titre (celui de la barre latérale). "
      + "Cherche aussi sur l’instance jumelle quand elle est configurée (le Pupitre du VPS, utilisé depuis le téléphone, ou celui du PC). "
      + "Par défaut : titre, résumé, dernier débrief et derniers échanges. `full: true` rend la discussion complète. "
      + "Les six dernières photos jointes à la conversation suivent le texte. "
      + "Utilise-le quand l’utilisateur cite une conversation (« @[Titre] », un id ou un nom).",
    inputSchema: {
      conversation: z.string().min(1).describe("Id ou titre de la conversation."),
      full: z.boolean().optional().describe("Rendre la discussion complète plutôt que le brief."),
    },
  }, async (args: { conversation: string; full?: boolean }) => {
    try {
      const reference = args.conversation.trim();
      const local: ConversationSource = { prefix: "/api" };
      const sources: ConversationSource[] = [local];
      const remoteInfo = await fetch(`${baseUrl()}/api/remote/info`).catch(() => null);
      if (remoteInfo?.ok) {
        const { label } = await remoteInfo.json() as { label: string };
        sources.push({ prefix: "/api/remote", origin: label });
      }
      const unreachable: string[] = [];

      const read = async (source: ConversationSource, id: string, known?: ConversationBrief) => {
        const conversationUrl = `${baseUrl()}${source.prefix}/conversations/${encodeURIComponent(id)}`;
        let brief = known;
        if (!brief) {
          const response = await fetch(`${conversationUrl}/brief`);
          if (!response.ok) throw new Error(await errorMessage(response));
          brief = await response.json() as ConversationBrief;
        }
        let body = renderConversationBrief(brief, source.origin);
        if (args.full) {
          const response = await fetch(`${conversationUrl}/discussion-document`);
          if (!response.ok) throw new Error(await errorMessage(response));
          const { contentMd } = await response.json() as { contentMd: string };
          body = truncatedDiscussion(contentMd, source.origin);
        }
        return await withConversationImages(conversationUrl, brief.images ?? [], body);
      };

      for (const source of sources) {
        const direct = await fetch(`${baseUrl()}${source.prefix}/conversations/${encodeURIComponent(reference)}/brief`);
        if (direct.ok) {
          const brief = await direct.json() as ConversationBrief;
          return await read(source, brief.id ?? reference, brief);
        }
        if (direct.status === 404) continue;
        if (!source.origin) throw new Error(await errorMessage(direct));
        unreachable.push(await remoteFailure(source.origin, direct));
      }

      const matches: Array<ConversationMatch & { source: ConversationSource }> = [];
      for (const source of sources) {
        if (source.origin && unreachable.length > 0) continue;
        const url = new URL(`${baseUrl()}${source.prefix}/conversation-references`);
        url.searchParams.set("q", reference);
        url.searchParams.set("limit", "8");
        const search = await fetch(url);
        if (!search.ok && source.origin) {
          unreachable.push(await remoteFailure(source.origin, search));
          continue;
        }
        if (!search.ok) throw new Error(await errorMessage(search));
        const found = await search.json() as ConversationMatch[];
        matches.push(...found.map((item) => ({ ...item, origin: source.origin, source })));
      }

      const exact = matches.filter((item) => item.title.trim().toLowerCase() === reference.toLowerCase());
      const chosen = exact.length === 1 ? exact[0] : matches.length === 1 ? matches[0] : null;
      if (chosen) return await read(chosen.source, chosen.id);
      const warning = unreachable.length > 0 ? `\n\nRecherche incomplète : ${unreachable.join(" ; ")}.` : "";
      if (matches.length === 0) return text(`Aucune conversation Pupitre ne correspond à « ${reference} ».${warning}`, true);
      return text([
        `Plusieurs conversations correspondent à « ${reference} » ; relance avec l’id voulu :`,
        ...matches.map((item) => `- ${item.id} · « ${item.title} » (projet ${item.project_name}, ${item.updated_at}${item.origin ? `, sur ${item.origin}` : ""})`),
      ].join("\n") + warning);
    } catch (error) {
      return text(`Lecture impossible : ${error instanceof Error ? error.message : String(error)}`, true);
    }
  });
  server.registerTool("read_maison_profile", {
    title: "Lire la fiche de l'utilisateur",
    description: "Lit la fiche de l'utilisateur dans sa Maison (wiki/moi.md) : prénom, travail, outils, préférences. "
      + "À lire quand une préférence personnelle compte pour la tâche ; les consignes du projet restent prioritaires. "
      + "Contenu personnel : ne le recopie ni dans le code, ni dans un commit, ni dans un message adressé à quelqu'un d'autre.",
    inputSchema: {},
  }, async () => {
    try {
      const response = await fetch(`${baseUrl()}/api/maison/profile`);
      if (!response.ok) throw new Error(await errorMessage(response));
      const read = await response.json() as { maison: string; profile: string; truncated: boolean };
      return text(`${read.profile}${read.truncated ? "\n\n[Fiche tronquée.]" : ""}\n\nAutres pages : index dans ${read.maison}/wiki/README.md.`);
    } catch (error) {
      return text(`Lecture impossible : ${error instanceof Error ? error.message : String(error)}`, true);
    }
  });
  server.registerTool("note_maison", {
    title: "Confier un fait à la Maison",
    description: "Confie à la Maison, la mémoire de l'utilisateur, un fait durable sur lui appris dans cette conversation : une préférence générale, une personne, une échéance, un outil, une décision qui dépasse ce projet. "
      + "Seulement ce qu'il a dit ou confirmé. Jamais un fait sur le code de ce projet, jamais un mot de passe, un code ou un numéro sensible. "
      + "Une idée par note. La Maison la rangera à sa place dans son wiki. Signale la note en une ligne dans ta réponse, avant les blocs TODO et FOLLOW-UP : « Noté pour la Maison : … ».",
    inputSchema: {
      fact: z.string().min(1).max(600).describe("Le fait, en une phrase compréhensible sans la conversation, avec le nom des personnes et les dates exactes."),
    },
  }, async (args: { fact: string }) => {
    try {
      const response = await fetch(`${baseUrl()}/api/maison/notes`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: conversationId(), fact: args.fact }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      const noted = await response.json() as { maison: string; file: string };
      return text(`Noté dans ${noted.file} de la Maison (${noted.maison}). Elle le rangera à sa place.`);
    } catch (error) {
      return text(`Note impossible : ${error instanceof Error ? error.message : String(error)}`, true);
    }
  });
  server.registerTool("ask_maison_questions", {
    title: "Poser des questions à l'utilisateur depuis la Maison",
    description: "Ouvre une conversation de la Maison où l'agent pose lui-même ces questions à l'utilisateur ; il y répondra quand il voudra, et la Maison rangera ses réponses dans son wiki. "
      + "Pour un travail mené sans lui (routine, revue, rangement du wiki) qui bute sur un fait douteux, contradictoire ou périmé : ne devine pas, demande. "
      + "Toutes les questions d'une même passe en un seul appel, chacune compréhensible seule, avec ce que tu sais déjà et les réponses probables. En conversation avec lui, pose la question dans ta réponse plutôt qu'avec cet outil.",
    inputSchema: {
      questions: z.string().min(1).max(4000).describe("Une question par ligne, chacune avec son contexte (date, source, réponses probables)."),
    },
  }, async (args: { questions: string }) => {
    try {
      const response = await fetch(`${baseUrl()}/api/maison/questions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: conversationId(), questions: args.questions }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      const opened = await response.json() as { conversationId: string };
      return text(`Questions posées dans une conversation de la Maison (${opened.conversationId}). L'utilisateur y répondra ; ne les repose pas ailleurs.`);
    } catch (error) {
      return text(`Questions impossibles à poser : ${error instanceof Error ? error.message : String(error)}`, true);
    }
  });
  server.registerTool("report_incident_triage", {
    title: "Rendre le triage d’un incident personnel",
    description: "Enregistre le verdict pour l’incident d’environnement lié à cette conversation.",
    inputSchema: {verdict:z.enum(["real_fixable","real_investigate","noise","uncertain"]),summary:z.string().min(1),evidence:z.array(z.string()).default([]),proposed_fix:z.string().optional()},
  }, async (report: {verdict:string;summary:string;evidence:string[];proposed_fix?:string}) => {
    try {
      const response=await fetch(`${baseUrl()}/api/personal-incidents/triage-report`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({conversationId:conversationId(),report})});
      if(!response.ok)throw new Error(await errorMessage(response));
      return text("Triage enregistré dans l’inbox d’incidents du projet.");
    }catch(error){return text(String(error),true);}
  });
  server.registerTool("git_commit", {
    title: "Committer des fichiers précis",
    description: "Ajoute et committe exactement les fichiers listés, sans toucher aux autres changements du dépôt, "
      + "puis pousse la branche courante si push=true. Les chemins sont relatifs au dépôt ou absolus. "
      + "Utilise cet outil quand ta commande shell `git add` ou `git commit` est refusée.",
    inputSchema: {
      repository: z.string().describe("Chemin absolu du dépôt Git."),
      paths: z.array(z.string().min(1)).min(1).describe("Fichiers à committer, suppressions comprises."),
      message: z.string().min(1).describe("Message de commit complet."),
      push: z.boolean().optional().default(false).describe("Pousse la branche courante après le commit."),
    },
  }, async (args: { repository: string; paths: string[]; message: string; push?: boolean }) => {
    try {
      return text(await commitPaths(args));
    } catch (error) {
      return text(`Commit impossible : ${error instanceof Error ? error.message : String(error)}`, true);
    }
  });
  return server;
}

export async function runPupitreMcp(): Promise<void> {
  await createPupitreServer().connect(new StdioServerTransport());
}

if (import.meta.main) await runPupitreMcp();

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import instructions from "../maison/instructions.md" with { type: "text" };
import icon from "../maison/icone.svg" with { type: "text" };
import { POINTERS_END, POINTERS_START } from "./project-pointers";
import type { Project, ProjectStore } from "./stores/projects";
import type { SettingsStore } from "./stores/settings";

export const MAISON_SETTING = "maison-v1";
const NAME = "Maison";
const FOLDERS = ["Maison", "maison", "Maison-Pupitre"] as const;
const INSTRUCTION_FILES = ["CLAUDE.md", "AGENTS.md"] as const;

export const MAISON_FILES: Record<string, string> = {
  "CLAUDE.md": instructions,
  "CLAUDE.local.md": `# Projets de cette machine\n\n${POINTERS_START}\n${POINTERS_END}\n`,
  ".gitignore": "CLAUDE.local.md\n",
  "logo.svg": icon,
  "wiki/README.md": "# Wiki\n\nUne ligne par page : `[Titre](fichier.md)`, puis ce qu'on y trouve.\n",
  "outils/README.md": "# Outils\n\nUne ligne par script : son nom, ce qu'il fait, comment le lancer.\n",
};

export type MaisonOutcome =
  | { kind: "known"; project: Project | null }
  | { kind: "adopted"; project: Project }
  | { kind: "created"; project: Project }
  | { kind: "declined"; path: string }
  | { kind: "unavailable" };

export interface MaisonDeps {
  projects: ProjectStore;
  settings: SettingsStore;
  home?: string;
  initGit?: (path: string) => void;
  now?: () => Date;
}

function isFolder(path: string): boolean {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

function hasInstructions(path: string): boolean {
  return INSTRUCTION_FILES.some((name) => existsSync(join(path, name)));
}

function isEmptyFolder(path: string): boolean {
  return isFolder(path) && readdirSync(path).length === 0;
}

function looksLikeMaison(project: Project): boolean {
  return project.name.trim().toLowerCase() === "maison" || basename(project.path).toLowerCase() === "maison";
}

function choose(home: string): { path: string; scaffold: boolean } | null {
  for (const folder of FOLDERS) {
    const path = join(home, folder);
    if (isFolder(path) && hasInstructions(path)) return { path, scaffold: false };
  }
  for (const folder of [FOLDERS[0], FOLDERS[2]]) {
    const path = join(home, folder);
    if (!existsSync(path) || isEmptyFolder(path)) return { path, scaffold: true };
  }
  return null;
}

export function scaffoldMaison(path: string, initGit: (path: string) => void = gitInit): void {
  for (const [relative, content] of Object.entries(MAISON_FILES)) {
    const file = join(path, relative);
    if (existsSync(file)) continue;
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, content);
  }
  const agents = join(path, "AGENTS.md");
  if (!existsSync(agents)) {
    try { symlinkSync("CLAUDE.md", agents); } catch { writeFileSync(agents, instructions); }
  }
  if (!existsSync(join(path, ".git"))) initGit(path);
}

function gitInit(path: string): void {
  if (!Bun.which("git")) return;
  const run = (args: string[]) => Bun.spawnSync(["git", "-C", path, ...args], { stdout: "ignore", stderr: "ignore" }).exitCode === 0;
  if (!run(["init", "--quiet"])) return;
  if (run(["add", "--all"])) run(["commit", "--quiet", "--message", "Maison : point de départ des conversations transverses"]);
}

/**
 * Une seule fois par instance : le réglage posé, un projet Maison retiré par
 * l'utilisateur n'est jamais recréé. Un dossier existant n'est jamais écrasé.
 */
export function ensureMaison(deps: MaisonDeps): MaisonOutcome {
  const { projects, settings } = deps;
  if (settings.get(MAISON_SETTING) !== null) return { kind: "known", project: projects.maison() };
  const remember = (project: Project | null, origin: string) =>
    settings.set(MAISON_SETTING, { projectId: project?.id ?? null, origin, at: (deps.now?.() ?? new Date()).toISOString() });

  const flagged = projects.maison();
  if (flagged) {
    remember(flagged, "flagged");
    return { kind: "known", project: flagged };
  }
  const existing = projects.list().find(looksLikeMaison);
  if (existing) {
    projects.markMaison(existing.id);
    remember(existing, "adopted");
    return { kind: "adopted", project: projects.get(existing.id)! };
  }

  const target = choose(deps.home ?? homedir());
  if (!target) return { kind: "unavailable" };
  if (projects.wasRemoved(target.path)) {
    remember(null, "removed");
    return { kind: "declined", path: target.path };
  }
  if (target.scaffold) scaffoldMaison(target.path, deps.initGit);
  const project = projects.create({ name: NAME, path: target.path });
  projects.markMaison(project.id);
  projects.moveToTop(project.id);
  remember(project, target.scaffold ? "created" : "adopted-folder");
  return { kind: target.scaffold ? "created" : "adopted", project: projects.get(project.id)! };
}

export const MAISON_INBOX = "wiki/a-ranger.md";
const INBOX_HEADER = "# À ranger\n\nFaits confiés par les conversations des autres projets. La Maison les range à leur place dans le wiki, puis vide ce fichier.\n\n";
const MAX_NOTE_CHARS = 600;

export class MaisonNoteError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function appendMaisonNote(maisonPath: string, note: { fact: string; project: string; conversation: string; date?: Date }): string {
  const fact = note.fact.replace(/\s+/g, " ").trim();
  if (!fact) throw new MaisonNoteError(400, "fait vide");
  if (fact.length > MAX_NOTE_CHARS) throw new MaisonNoteError(400, `fait trop long : ${MAX_NOTE_CHARS} caractères au plus, une seule idée par note`);
  const file = join(maisonPath, MAISON_INBOX);
  mkdirSync(join(file, ".."), { recursive: true });
  if (!existsSync(file)) writeFileSync(file, INBOX_HEADER);
  const day = (note.date ?? new Date()).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
  const conversation = note.conversation.replace(/\s+/g, " ").trim();
  appendFileSync(file, `- ${day} · ${note.project} · « ${conversation} » : ${fact}\n`);
  return MAISON_INBOX;
}

export const MAISON_PROFILE = "wiki/moi.md";
const MAX_PROFILE_CHARS = 12_000;

/** Le titre de `wiki/moi.md` porte le prénom ; « # Moi » veut dire qu'il n'est pas encore connu. */
export function maisonUserName(projects: Pick<ProjectStore, "maison">): string | null {
  const maison = projects.maison();
  if (!maison) return null;
  try {
    const title = readFileSync(join(maison.path, MAISON_PROFILE), "utf8").match(/^#[ \t]+(.+?)[ \t]*$/m)?.[1];
    if (!title || title.length > 40 || /^moi\b/i.test(title)) return null;
    return title;
  } catch {
    return null;
  }
}

export function readMaisonProfile(projects: Pick<ProjectStore, "maison">): { maison: string; profile: string; truncated: boolean } {
  const maison = projects.maison();
  if (!maison) throw new MaisonNoteError(404, "aucune Maison dans Pupitre");
  const file = join(maison.path, MAISON_PROFILE);
  if (!existsSync(file)) throw new MaisonNoteError(404, "pas encore de fiche : la Maison l'écrit à l'interview d'accueil");
  const content = readFileSync(file, "utf8");
  return { maison: maison.path, profile: content.slice(0, MAX_PROFILE_CHARS), truncated: content.length > MAX_PROFILE_CHARS };
}

export const MAISON_QUESTIONS_TITLE = "Questions de la Maison";
const MAX_QUESTIONS_CHARS = 4_000;

export function maisonQuestionsPrompt(questions: string, source: string, date = new Date()): string {
  const text = questions.trim();
  if (!text) throw new MaisonNoteError(400, "aucune question");
  if (text.length > MAX_QUESTIONS_CHARS) throw new MaisonNoteError(400, `questions trop longues : ${MAX_QUESTIONS_CHARS} caractères au plus`);
  const day = date.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
  return [
    `${MAISON_QUESTIONS_TITLE}, ouvertes le ${day} par la conversation « ${source.replace(/\s+/g, " ").trim()} ». L'utilisateur n'a encore rien écrit : c'est toi qui ouvres cette conversation.`,
    "Pose-lui les questions ci-dessous en une réponse courte : une phrase qui dit d'où elles viennent, puis le bloc TODO avec une ligne par question. Quand les réponses possibles sont connues, écris la ligne en décision cliquable, la plus probable en premier.",
    `Quand il répond, range chaque réponse à sa place dans le wiki, datée et sourcée (« conversation ${MAISON_QUESTIONS_TITLE} »), puis applique les règles Git du CLAUDE.md. Une question laissée sans réponse ne se repose pas avant la revue suivante.`,
    `Questions :\n${text}`,
  ].join("\n\n");
}

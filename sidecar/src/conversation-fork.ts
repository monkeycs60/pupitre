import type { GitProjectService } from "./git";
import type { WorktreeFork } from "./git-fork";
import type { Conversation } from "./stores/conversations";
import type { Project } from "./stores/projects";
import { conversationCwd, conversationWorktrees } from "./workspace";

export async function forkWorktrees(
  git: Pick<GitProjectService, "forkWorktrees">,
  project: Project,
  source: Conversation,
): Promise<WorktreeFork[]> {
  const worktrees = conversationWorktrees(source);
  return git.forkWorktrees(project.id, worktrees.length > 0 ? worktrees : [conversationCwd(project, source)]);
}

function workspaceLines(fork: WorktreeFork): string[] {
  const changes = {
    none: "L’original n’avait aucune modification non commitée.",
    copied: "Les modifications non commitées de l’original y ont été reprises telles quelles.",
    failed: "Les modifications non commitées de l’original n’ont pas pu y être reprises : elles n’existent que dans l’original.",
  }[fork.changes];
  return [
    `- \`${fork.path}\`, branche \`${fork.branch}\`, copie de \`${fork.source}\`. ${changes}`,
    ...(fork.skippedFiles.length > 0
      ? [`  Fichiers non suivis laissés dans l’original : ${fork.skippedFiles.slice(0, 20).join(", ")}${fork.skippedFiles.length > 20 ? "…" : ""}.`]
      : []),
  ];
}

export function forkPreamble(project: Project, source: Conversation, forks: WorktreeFork[]): string {
  const workspace = forks.length > 0
    ? [
        "Tu travailles dans ton propre espace Git, séparé de celui de l’original :",
        ...forks.flatMap(workspaceLines),
        "Les chemins cités plus haut dans la conversation désignent l’original : utilise leur équivalent dans ton espace, n’écris rien dans l’original. Les fichiers ignorés par Git (node_modules, .env, builds) n’ont pas été copiés.",
      ]
    : [
        `Tu travailles dans le même dossier que l’original (\`${conversationCwd(project, source)}\`), qui n’a pas d’espace Git séparé : l’original peut y modifier des fichiers en même temps que toi.`,
      ];
  return [
    "[Copie de conversation — /fork]",
    `Tu es une copie de la conversation « ${source.title} » (${source.id}). Tu en gardes toute la mémoire. L’original continue de son côté et ne voit rien de ce que tu fais.`,
    "Traite seulement la demande en tête de ce message. Ne reprends ni ne termine ce que l’original avait en cours : les appels d’outils, sous-agents et tâches de fond interrompus plus haut lui appartiennent.",
    ...workspace,
  ].join("\n");
}

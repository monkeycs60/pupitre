import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Project } from "./stores/projects";

export const POINTERS_START = "<!-- pupitre:projets -->";
export const POINTERS_END = "<!-- /pupitre:projets -->";
const INSTRUCTION_FILES = ["CLAUDE.md", "AGENTS.md"] as const;
const POINTER_FILES = [...INSTRUCTION_FILES, "CLAUDE.local.md"] as const;

type PointerProject = Pick<Project, "id" | "name" | "path" | "archived_at">;

export interface PointerDeps {
  remoteOf(path: string): string | null;
  home: string;
}

export function displayPath(path: string, home: string): string {
  return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/** Une URL https peut porter un jeton dans sa partie utilisateur. */
export function publicRemote(url: string): string {
  return url.replace(/^(https?:\/\/)[^/@]+@/i, "$1");
}

export function gitRemote(path: string): string | null {
  const result = Bun.spawnSync(["git", "-C", path, "config", "--get", "remote.origin.url"], { stdout: "pipe", stderr: "ignore" });
  const url = result.exitCode === 0 ? result.stdout.toString().trim() : "";
  return url ? publicRemote(url) : null;
}

function instructionFile(path: string): string | null {
  return INSTRUCTION_FILES.find((name) => existsSync(join(path, name))) ?? null;
}

export function renderPointers(home: PointerProject, projects: PointerProject[], deps: PointerDeps): string {
  return projects
    .filter((project) => project.id !== home.id && !project.archived_at)
    .sort((a, b) => a.name.localeCompare(b.name, "fr"))
    .map((project) => {
      const remote = deps.remoteOf(project.path);
      const instructions = instructionFile(project.path);
      return [
        `- **${project.name}** : \`${displayPath(project.path, deps.home)}\`.`,
        remote ? ` Clone depuis \`${remote}\` s'il manque.` : "",
        instructions ? ` Lis son ${instructions} avant d'y toucher.` : "",
      ].join("");
    })
    .join("\n");
}

export function replacePointerBlock(content: string, pointers: string): string | null {
  const start = content.indexOf(POINTERS_START);
  const end = content.indexOf(POINTERS_END, start + POINTERS_START.length);
  if (start < 0 || end < 0) return null;
  return `${content.slice(0, start + POINTERS_START.length)}\n${pointers}\n${content.slice(end)}`;
}

/** Deux instances qui listent le même projet y réécrivent chacune leur propre liste de projets. */
export function syncProjectPointers(projects: PointerProject[], deps: PointerDeps = { remoteOf: gitRemote, home: homedir() }): string[] {
  const written: string[] = [];
  const seen = new Set<string>();
  const remotes = new Map<string, string | null>();
  const cachedDeps: PointerDeps = {
    home: deps.home,
    remoteOf: (path) => {
      if (!remotes.has(path)) remotes.set(path, deps.remoteOf(path));
      return remotes.get(path)!;
    },
  };
  for (const project of projects) {
    if (project.archived_at) continue;
    for (const name of POINTER_FILES) {
      const file = join(project.path, name);
      if (!existsSync(file) || !statSync(file).isFile()) continue;
      const real = realpathSync(file);
      if (seen.has(real)) continue;
      seen.add(real);
      const content = readFileSync(real, "utf8");
      if (!content.includes(POINTERS_START)) continue;
      const next = replacePointerBlock(content, renderPointers(project, projects, cachedDeps));
      if (next === null || next === content) continue;
      writeFileSync(real, next);
      written.push(real);
    }
  }
  return written;
}

export function refreshProjectPointers(projects: { list(): Project[] }): void {
  try {
    syncProjectPointers(projects.list());
  } catch (error) {
    console.error("[pointeurs] réécriture impossible", error);
  }
}

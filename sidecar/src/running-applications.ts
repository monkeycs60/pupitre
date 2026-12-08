import { canonicalPath } from "./filesystem-path";
import { listeningSockets, listeningSocketsAsync, processCwd, processCommand, type ListeningSocket } from './host-processes';
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export interface ApplicationContext {
  projectId: string;
  projectName: string;
  root: string;
  kind: "project" | "worktree";
}

export interface RunningApplication {
  id: string;
  name: string;
  projectId: string;
  projectName: string;
  workspace: string;
  branch: string | null;
  ticket?: { key: string; title: string; url: string | null } | null;
  cwd: string;
  process: string;
  pid: number;
  port: number;
  url: string;
}

export { parseLinuxSockets as parseListeningSockets } from './host-processes';

export function inspectorPort(command: string): number | null {
  const value = command.match(/(?:^|\s)--inspect(?:-brk)?(?:=([^\s]+))?(?:\s|$)/u)?.[1];
  if (value === undefined) return command.includes("--inspect") ? 9_229 : null;
  const port = Number(/^\d+$/u.test(value) ? value : value.match(/:(\d+)$/u)?.[1] ?? 9_229);
  return Number.isInteger(port) ? port : null;
}

export function isExcludedApplicationProcess(process: string): boolean {
  return /^(?:agent-browser|brave|chrome|chromium|code|firefox)(?:-|$)/iu.test(process);
}

function isInside(path: string, root: string): boolean {
  const relative = path.slice(root.length);
  return path === root || (path.startsWith(root) && relative.startsWith("/"));
}

export function contextForCwd(cwd: string, contexts: ApplicationContext[]): ApplicationContext | null {
  return contexts
    .filter((context) => isInside(cwd, context.root))
    .sort((left, right) => right.root.length - left.root.length)[0] ?? null;
}

function packageName(cwd: string, boundary: string): string | null {
  let directory = cwd;
  while (isInside(directory, boundary)) {
    const path = join(directory, "package.json");
    if (existsSync(path)) {
      try {
        const value = JSON.parse(readFileSync(path, "utf8")) as { name?: unknown };
        if (typeof value.name === "string" && value.name.trim()) return value.name.trim();
      } catch {}
    }
    if (directory === boundary) break;
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return null;
}

function currentBranch(cwd: string): string | null {
  const result = Bun.spawnSync(["git", "-C", cwd, "branch", "--show-current"], {
    stderr: "ignore",
  });
  if (result.exitCode !== 0) return null;
  return result.stdout.toString().trim() || null;
}

export async function listRunningApplicationsAsync(contexts: ApplicationContext[]): Promise<RunningApplication[]> {
  return listRunningApplications(contexts, await listeningSocketsAsync());
}

export function listRunningApplications(
  contexts: ApplicationContext[],
  sockets: ListeningSocket[] = listeningSockets(),
): RunningApplication[] {

  const normalizedContexts = contexts.map((context) => ({
    ...context,
    root: canonicalPath(context.root),
  }));
  const cwdCache = new Map<number, string | null>();
  const commandCache = new Map<number, string>();
  const branchCache = new Map<string, string | null>();

  return sockets
    .flatMap((socket): RunningApplication[] => {
      if (isExcludedApplicationProcess(socket.process)) return [];
      let cwd = cwdCache.get(socket.pid);
      if (cwd === undefined) {
        cwd = processCwd(socket.pid);
        cwdCache.set(socket.pid, cwd);
      }
      if (!cwd) return [];
      const context = contextForCwd(cwd, normalizedContexts);
      if (!context) return [];
      let command = commandCache.get(socket.pid);
      if (command === undefined) {
        command = processCommand(socket.pid);
        commandCache.set(socket.pid, command);
      }
      if (inspectorPort(command) === socket.port) return [];

      let branch = branchCache.get(cwd);
      if (branch === undefined) {
        branch = currentBranch(cwd);
        branchCache.set(cwd, branch);
      }
      const name = packageName(cwd, context.root) ?? basename(cwd) ?? socket.process;
      return [{
        id: `${socket.pid}:${socket.port}`,
        name,
        projectId: context.projectId,
        projectName: context.projectName,
        workspace: context.kind === "worktree" ? basename(context.root) : basename(cwd),
        branch,
        cwd,
        process: socket.process,
        pid: socket.pid,
        port: socket.port,
        url: `http://localhost:${socket.port}`,
      }];
    })
    .sort((left, right) => left.projectName.localeCompare(right.projectName)
      || left.name.localeCompare(right.name)
      || left.port - right.port);
}

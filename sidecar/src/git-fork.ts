import { existsSync } from "node:fs";
import { cp, lstat, mkdir } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { canonicalPath } from "./filesystem-path";
import { GitProjectError } from "./git";

const MAX_UNTRACKED_FILE_BYTES = 20 * 1024 * 1024;
const MAX_UNTRACKED_TOTAL_BYTES = 200 * 1024 * 1024;

export interface WorktreeFork {
  source: string;
  path: string;
  branch: string;
  changes: "none" | "copied" | "failed";
  skippedFiles: string[];
}

async function git(cwd: string, args: string[]): Promise<string> {
  const child = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0) throw new GitProjectError(stderr.trim() || "commande Git impossible");
  return stdout;
}

async function optionalGit(cwd: string, args: string[]): Promise<string | null> {
  if (!existsSync(cwd)) return null;
  return git(cwd, args).then((output) => output.trim(), () => null);
}

async function mainRepository(source: string): Promise<string> {
  const listing = await git(source, ["worktree", "list", "--porcelain"]);
  return listing.split("\n", 1)[0]!.replace(/^worktree /, "");
}

function repositoryDirectory(projectPath: string, repository: string): string[] {
  const path = relative(canonicalPath(projectPath), canonicalPath(repository));
  if (path === "") return [];
  return [path.startsWith("..") ? basename(repository) : path.replaceAll(/[\\/]/g, "-")];
}

async function freeBranch(source: string, parent: string, sourceBranch: string): Promise<{ branch: string; directory: string }> {
  const root = sourceBranch.replace(/-fork(-\d+)?$/, "");
  for (let index = 1; ; index += 1) {
    const branch = `${root}-fork${index === 1 ? "" : `-${index}`}`;
    const directory = join(parent, branch.replaceAll("/", "-"));
    const taken = await optionalGit(source, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
    if (taken === null && !existsSync(directory)) return { branch, directory };
  }
}

async function copyUntracked(source: string, target: string): Promise<{ copied: number; skipped: string[] }> {
  const listing = await git(source, ["ls-files", "--others", "--exclude-standard", "-z"]);
  const skipped: string[] = [];
  let copied = 0;
  let total = 0;
  for (const file of listing.split("\0").filter(Boolean)) {
    const stats = await lstat(join(source, file)).catch(() => null);
    const copiable = stats !== null && (stats.isFile() || stats.isSymbolicLink());
    if (!copiable || stats.size > MAX_UNTRACKED_FILE_BYTES || total + stats.size > MAX_UNTRACKED_TOTAL_BYTES) {
      skipped.push(file);
      continue;
    }
    await mkdir(dirname(join(target, file)), { recursive: true });
    await cp(join(source, file), join(target, file), { verbatimSymlinks: true });
    total += stats.size;
    copied += 1;
  }
  return { copied, skipped };
}

async function carryChanges(source: string, target: string): Promise<Pick<WorktreeFork, "changes" | "skippedFiles">> {
  try {
    const snapshot = (await git(source, ["stash", "create"])).trim();
    if (snapshot !== "") await git(target, ["stash", "apply", "--quiet", snapshot]);
    const { copied, skipped } = await copyUntracked(source, target);
    return { changes: snapshot !== "" || copied > 0 ? "copied" : "none", skippedFiles: skipped };
  } catch (error) {
    console.error("Reprise des modifications en cours impossible", error);
    return { changes: "failed", skippedFiles: [] };
  }
}

export async function forkWorktree(input: {
  worktreeRoot: string;
  projectId: string;
  projectPath: string;
  sourcePath: string;
}): Promise<WorktreeFork | null> {
  const source = await optionalGit(input.sourcePath, ["rev-parse", "--show-toplevel"]);
  if (source === null) return null;
  const head = await optionalGit(source, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  if (head === null) return null;
  const sourceBranch = await optionalGit(source, ["symbolic-ref", "--short", "-q", "HEAD"])
    ?? `detached-${head.slice(0, 8)}`;
  const parent = join(
    input.worktreeRoot,
    input.projectId,
    ...repositoryDirectory(input.projectPath, await mainRepository(source)),
  );
  const { branch, directory } = await freeBranch(source, parent, sourceBranch);
  await mkdir(parent, { recursive: true });
  await git(source, ["worktree", "add", "-b", branch, directory, head]);
  return { source, path: canonicalPath(directory), branch, ...await carryChanges(source, directory) };
}

export async function discardWorktreeFork(fork: WorktreeFork): Promise<void> {
  await optionalGit(fork.source, ["worktree", "remove", "--force", fork.path]);
  await optionalGit(fork.source, ["branch", "-D", fork.branch]);
}

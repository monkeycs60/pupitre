import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db";
import { GitProjectService } from "../src/git";
import { ProjectStore } from "../src/stores/projects";

let root: string;
let repo: string;
let projects: ProjectStore;
let git: GitProjectService;
let projectId: string;

function run(cwd: string, ...args: string[]): string {
  const result = Bun.spawnSync(["git", ...args], { cwd });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

function initRepository(path: string): void {
  mkdirSync(path, { recursive: true });
  run(path, "init", "-q", "-b", "main");
  run(path, "config", "user.email", "git@example.test");
  run(path, "config", "user.name", "Git Fixture");
  writeFileSync(join(path, "README.md"), "base\n");
  writeFileSync(join(path, "supprime.txt"), "à supprimer\n");
  writeFileSync(join(path, ".gitignore"), "node_modules\n.env\n");
  run(path, "add", ".");
  run(path, "commit", "-qm", "socle");
}

const fork = async (path = repo) => {
  const [first] = await git.forkWorktrees(projectId, [path]);
  if (!first) throw new Error("aucune copie créée");
  return first;
};

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "pupitre-fork-")));
  repo = join(root, "repo");
  initRepository(repo);
  const db = openDb(join(root, "data"));
  projects = new ProjectStore(db);
  projectId = projects.create({ name: "fork", path: repo }).id;
  git = new GitProjectService(db, projects, { worktreeRoot: join(root, "worktrees") });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

test("la copie part du commit de l'original, sur sa propre branche", async () => {
  const copy = await fork();

  expect(copy).toEqual({ source: repo, path: join(root, "worktrees", projectId, "main-fork"), branch: "main-fork", changes: "none", skippedFiles: [] });
  expect(run(copy.path, "rev-parse", "HEAD")).toBe(run(repo, "rev-parse", "HEAD"));
  expect(run(copy.path, "branch", "--show-current")).toBe("main-fork");
  expect(run(repo, "branch", "--show-current")).toBe("main");
});

test("la copie reprend le travail non commité sans rien changer dans l'original", async () => {
  writeFileSync(join(repo, "README.md"), "en cours\n");
  writeFileSync(join(repo, "indexe.txt"), "déjà ajouté\n");
  run(repo, "add", "indexe.txt");
  rmSync(join(repo, "supprime.txt"));
  mkdirSync(join(repo, "notes"));
  writeFileSync(join(repo, "notes", "été à faire.md"), "non suivi\n");
  symlinkSync("README.md", join(repo, "lien"));
  mkdirSync(join(repo, "node_modules"));
  writeFileSync(join(repo, "node_modules", "paquet.js"), "ignoré\n");
  writeFileSync(join(repo, ".env"), "SECRET=1\n");
  const before = run(repo, "status", "--porcelain");

  const copy = await fork();

  expect(copy.changes).toBe("copied");
  expect(readFileSync(join(copy.path, "README.md"), "utf8")).toBe("en cours\n");
  expect(readFileSync(join(copy.path, "indexe.txt"), "utf8")).toBe("déjà ajouté\n");
  expect(existsSync(join(copy.path, "supprime.txt"))).toBe(false);
  expect(readFileSync(join(copy.path, "notes", "été à faire.md"), "utf8")).toBe("non suivi\n");
  expect(lstatSync(join(copy.path, "lien")).isSymbolicLink()).toBe(true);
  expect(existsSync(join(copy.path, "node_modules"))).toBe(false);
  expect(existsSync(join(copy.path, ".env"))).toBe(false);
  expect(run(repo, "status", "--porcelain")).toBe(before);
  expect(run(repo, "stash", "list")).toBe("");
});

test("écrire dans la copie ne touche pas l'original", async () => {
  const copy = await fork();
  writeFileSync(join(copy.path, "README.md"), "copie\n");
  run(copy.path, "commit", "-qam", "travail de la copie");

  expect(readFileSync(join(repo, "README.md"), "utf8")).toBe("base\n");
  expect(run(repo, "log", "--oneline").split("\n")).toHaveLength(1);
});

test("plusieurs copies prennent des branches distinctes, même depuis une copie", async () => {
  const first = await fork();
  const second = await fork();
  const third = await fork(first.path);

  expect([first.branch, second.branch, third.branch]).toEqual(["main-fork", "main-fork-2", "main-fork-3"]);
  expect(third.source).toBe(first.path);
});

test("un fichier non suivi trop gros reste dans l'original et est signalé", async () => {
  writeFileSync(join(repo, "video.bin"), Buffer.alloc(21 * 1024 * 1024));
  mkdirSync(join(repo, "imbrique"));
  run(join(repo, "imbrique"), "init", "-q");
  writeFileSync(join(repo, "imbrique", "a.txt"), "dépôt imbriqué\n");

  const copy = await fork();

  expect(copy.skippedFiles.sort()).toEqual(["imbrique/", "video.bin"]);
  expect(existsSync(join(copy.path, "video.bin"))).toBe(false);
});

test("un conflit de fusion dans l'original n'empêche pas la copie, sans ses modifications", async () => {
  run(repo, "checkout", "-qb", "autre");
  writeFileSync(join(repo, "README.md"), "autre\n");
  run(repo, "commit", "-qam", "autre");
  run(repo, "checkout", "-q", "main");
  writeFileSync(join(repo, "README.md"), "main\n");
  run(repo, "commit", "-qam", "main");
  Bun.spawnSync(["git", "merge", "autre"], { cwd: repo });

  const copy = await fork();

  expect(copy.changes).toBe("failed");
  expect(readFileSync(join(copy.path, "README.md"), "utf8")).toBe("main\n");
});

test("un HEAD détaché se copie aussi", async () => {
  run(repo, "checkout", "-q", "--detach");
  expect((await fork()).branch).toMatch(/^detached-[0-9a-f]{8}-fork$/);
});

test("sans dépôt Git ou sans commit, aucune copie de dossier", async () => {
  const plain = join(root, "dossier");
  mkdirSync(plain);
  const empty = join(root, "vide");
  mkdirSync(empty);
  run(empty, "init", "-q");

  expect(await git.forkWorktrees(projectId, [plain])).toEqual([]);
  expect(await git.forkWorktrees(projectId, [empty])).toEqual([]);
  expect(await git.forkWorktrees(projectId, [join(root, "absent")])).toEqual([]);
});

test("les dépôts imbriqués d'un projet se copient dans des dossiers séparés", async () => {
  const parent = join(root, "multi");
  initRepository(join(parent, "apps", "web"));
  initRepository(join(parent, "apps", "api"));
  const multi = projects.create({ name: "multi", path: parent }).id;

  const forks = await git.forkWorktrees(multi, [join(parent, "apps", "web"), join(parent, "apps", "api")]);

  expect(forks.map((item) => item.path)).toEqual([
    join(root, "worktrees", multi, "apps-web", "main-fork"),
    join(root, "worktrees", multi, "apps-api", "main-fork"),
  ]);
});

test("si un dépôt échoue, les copies déjà créées sont retirées", async () => {
  const parent = join(root, "multi");
  initRepository(join(parent, "web"));
  initRepository(join(parent, "api"));
  const multi = projects.create({ name: "multi", path: parent }).id;
  mkdirSync(join(root, "worktrees", multi), { recursive: true });
  writeFileSync(join(root, "worktrees", multi, "api"), "fichier à la place du dossier");

  await expect(git.forkWorktrees(multi, [join(parent, "web"), join(parent, "api")])).rejects.toThrow();

  expect(existsSync(join(root, "worktrees", multi, "web", "main-fork"))).toBe(false);
  expect(run(join(parent, "web"), "branch", "--list", "main-fork")).toBe("");
});

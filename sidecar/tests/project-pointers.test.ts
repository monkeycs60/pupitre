import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { POINTERS_END, POINTERS_START, publicRemote, syncProjectPointers } from "../src/project-pointers";

function setup() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "pupitre-pointeurs-")));
  const dir = (name: string) => { const path = join(home, name); mkdirSync(path, { recursive: true }); return path; };
  const maison = dir("maison");
  const api = dir("Desktop/api");
  const notes = dir("Desktop/notes");
  const archive = dir("Desktop/vieux");
  writeFileSync(join(api, "CLAUDE.md"), "# API\n");
  writeFileSync(join(maison, "CLAUDE.md"), `# Maison\n\n## Autres dépôts\n${POINTERS_START}\nancienne liste\n${POINTERS_END}\n\nFin.\n`);
  const projects = [
    { id: "m", name: "Maison", path: maison, archived_at: null },
    { id: "n", name: "notes", path: notes, archived_at: null },
    { id: "a", name: "api", path: api, archived_at: null },
    { id: "v", name: "vieux", path: archive, archived_at: "2026-11-01T00:00:00.000Z" },
  ];
  const remotes: Record<string, string> = { [api]: "git@example.com:acme/api.git" };
  return { home, maison, api, projects, deps: { home, remoteOf: (path: string) => remotes[path] ?? null } };
}

test("remplace la liste entre les marqueurs par les autres projets actifs", () => {
  const { maison, projects, deps } = setup();
  expect(syncProjectPointers(projects, deps)).toEqual([join(maison, "CLAUDE.md")]);
  expect(readFileSync(join(maison, "CLAUDE.md"), "utf8")).toBe([
    "# Maison", "", "## Autres dépôts", POINTERS_START,
    "- **api** : `~/Desktop/api`. Clone depuis `git@example.com:acme/api.git` s'il manque. Lis son CLAUDE.md avant d'y toucher.",
    "- **notes** : `~/Desktop/notes`.",
    POINTERS_END, "", "Fin.", "",
  ].join("\n"));
});

test("laisse intact un fichier déjà à jour ou sans marqueurs", () => {
  const { maison, api, projects, deps } = setup();
  syncProjectPointers(projects, deps);
  const before = statSync(join(maison, "CLAUDE.md")).mtimeMs;
  expect(syncProjectPointers(projects, deps)).toEqual([]);
  expect(statSync(join(maison, "CLAUDE.md")).mtimeMs).toBe(before);
  expect(readFileSync(join(api, "CLAUDE.md"), "utf8")).toBe("# API\n");
});

test("écrit une seule fois quand AGENTS.md est un lien vers CLAUDE.md", () => {
  const { maison, projects, deps } = setup();
  symlinkSync("CLAUDE.md", join(maison, "AGENTS.md"));
  expect(syncProjectPointers(projects, deps)).toEqual([join(maison, "CLAUDE.md")]);
});

test("ignore un marqueur de début sans marqueur de fin", () => {
  const { maison, projects, deps } = setup();
  writeFileSync(join(maison, "CLAUDE.md"), `${POINTERS_START}\nliste\n`);
  expect(syncProjectPointers(projects, deps)).toEqual([]);
});

test("retire l'identifiant d'une URL https", () => {
  expect(publicRemote("https://oauth2:secret@gitlab.com/acme/api.git")).toBe("https://gitlab.com/acme/api.git");
  expect(publicRemote("git@github.com:acme/api.git")).toBe("git@github.com:acme/api.git");
});

test("remplit aussi le CLAUDE.local.md propre à la machine", () => {
  const { maison, projects, deps } = setup();
  writeFileSync(join(maison, "CLAUDE.md"), "# Maison\n");
  writeFileSync(join(maison, "CLAUDE.local.md"), `${POINTERS_START}\n${POINTERS_END}\n`);
  expect(syncProjectPointers(projects, deps)).toEqual([join(maison, "CLAUDE.local.md")]);
  expect(readFileSync(join(maison, "CLAUDE.local.md"), "utf8")).toContain("- **api** : `~/Desktop/api`.");
});

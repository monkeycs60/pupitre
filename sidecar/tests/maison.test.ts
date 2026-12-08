import { expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db";
import { ensureMaison, MAISON_FILES, MAISON_SETTING, maisonQuestionsPrompt, maisonUserName } from "../src/maison";
import { syncProjectPointers } from "../src/project-pointers";
import { ProjectStore } from "../src/stores/projects";
import { SettingsStore } from "../src/stores/settings";

function setup() {
  const root = mkdtempSync(join(tmpdir(), "maison-"));
  const home = join(root, "home");
  mkdirSync(home);
  const db = openDb(join(root, "data"));
  const projects = new ProjectStore(db);
  const settings = new SettingsStore(db);
  const gitInits: string[] = [];
  const run = () => ensureMaison({ projects, settings, home, initGit: (path) => gitInits.push(path) });
  return { home, projects, settings, gitInits, run };
}

test("premier lancement : crée ~/Maison, son gabarit et le projet en tête", () => {
  const { home, projects, settings, gitInits, run } = setup();
  const other = projects.create({ name: "site", path: join(home, "site") });
  projects.reorder([other.id]);

  const outcome = run();

  const path = join(home, "Maison");
  expect(outcome.kind).toBe("created");
  for (const file of Object.keys(MAISON_FILES)) expect(existsSync(join(path, file))).toBe(true);
  expect(readFileSync(join(path, "CLAUDE.md"), "utf8")).toContain("## Faire connaissance");
  expect(readFileSync(join(path, "CLAUDE.md"), "utf8")).not.toMatch(/Clément|Vrac|Doppler|Affilae/);
  expect(lstatSync(join(path, "AGENTS.md")).isSymbolicLink()).toBe(true);
  expect(gitInits).toEqual([path]);
  expect(projects.list().map((project) => project.name)).toEqual(["Maison", "site"]);
  expect(projects.maison()?.path).toBe(path);
  expect(settings.get<{ origin: string }>(MAISON_SETTING)?.origin).toBe("created");
});

test("une Maison retirée par l'utilisateur n'est jamais recréée", () => {
  const { home, projects, run } = setup();
  const created = run();
  if (created.kind !== "created") throw new Error(created.kind);
  projects.remove(created.project.id);

  expect(run()).toEqual({ kind: "known", project: null });
  expect(projects.list()).toEqual([]);
  expect(readdirSync(home)).toEqual(["Maison"]);
});

test("mise à jour : un projet Maison existant est reconnu sans toucher à ses fichiers ni à sa place", () => {
  const { home, projects, gitInits, run } = setup();
  const path = join(home, "maison");
  mkdirSync(path);
  writeFileSync(join(path, "CLAUDE.md"), "# Ma maison\n");
  const code = projects.create({ name: "code", path: join(home, "code") });
  const maison = projects.create({ name: "Maison", path });
  projects.reorder([code.id, maison.id]);

  const outcome = run();

  expect(outcome.kind).toBe("adopted");
  expect(readdirSync(path)).toEqual(["CLAUDE.md"]);
  expect(readFileSync(join(path, "CLAUDE.md"), "utf8")).toBe("# Ma maison\n");
  expect(gitInits).toEqual([]);
  expect(projects.list().map((project) => project.name)).toEqual(["code", "Maison"]);
  expect(projects.maison()?.id).toBe(maison.id);
  expect(existsSync(join(home, "Maison"))).toBe(false);
});

test("mise à jour : un dossier ~/maison déjà décrit devient le projet, tel quel", () => {
  const { home, projects, run } = setup();
  const path = join(home, "maison");
  mkdirSync(path);
  writeFileSync(join(path, "AGENTS.md"), "# Notes\n");

  const outcome = run();

  expect(outcome.kind).toBe("adopted");
  expect(projects.maison()?.path).toBe(path);
  expect(readdirSync(path)).toEqual(["AGENTS.md"]);
});

test("un ~/Maison déjà rempli d'autre chose reste intact : la Maison va dans ~/Maison-Pupitre", () => {
  const { home, projects, run } = setup();
  mkdirSync(join(home, "Maison"));
  writeFileSync(join(home, "Maison", "devis-toiture.pdf"), "pdf");

  const outcome = run();

  expect(outcome.kind).toBe("created");
  expect(readdirSync(join(home, "Maison"))).toEqual(["devis-toiture.pdf"]);
  expect(projects.maison()?.path).toBe(join(home, "Maison-Pupitre"));
});

test("un projet retiré au même endroit avant la mise à jour n'est pas ressuscité", () => {
  const { home, projects, run } = setup();
  const removed = projects.create({ name: "Notes", path: join(home, "Maison") });
  projects.remove(removed.id);

  expect(run()).toEqual({ kind: "declined", path: join(home, "Maison") });
  expect(projects.list()).toEqual([]);
  expect(run().kind).toBe("known");
});

test("la liste des autres projets s'écrit dans CLAUDE.local.md, ignoré par Git", () => {
  const { home, projects, run } = setup();
  mkdirSync(join(home, "site"));
  projects.create({ name: "site", path: join(home, "site") });
  run();

  syncProjectPointers(projects.list(), { remoteOf: () => null, home });

  const local = readFileSync(join(home, "Maison", "CLAUDE.local.md"), "utf8");
  expect(local).toContain("- **site** : `~/site`.");
  expect(local).not.toContain("**Maison**");
  expect(readFileSync(join(home, "Maison", ".gitignore"), "utf8")).toContain("CLAUDE.local.md");
});

test("le prénom vient du titre de wiki/moi.md, « # Moi » ne compte pas", () => {
  const { home, projects, run } = setup();
  expect(maisonUserName(projects)).toBeNull();
  run();
  const profile = join(home, "Maison", "wiki", "moi.md");
  expect(maisonUserName(projects)).toBeNull();
  writeFileSync(profile, "# Moi\n\nInterview d'accueil proposée le 05/12/2026.\n");
  expect(maisonUserName(projects)).toBeNull();
  writeFileSync(profile, "Notes\n\n# Camille\n\n## Travail\n");
  expect(maisonUserName(projects)).toBe("Camille");
});

test("les questions de la Maison disent d'où elles viennent et refusent le vide", () => {
  const prompt = maisonQuestionsPrompt("Le voyage du 15/12 : en couple ?", "Revue\ndu soir", new Date("2026-12-06T19:00:00"));
  expect(prompt).toStartWith("Questions de la Maison, ouvertes le 06/12/2026 par la conversation « Revue du soir ».");
  expect(prompt).toEndWith("Questions :\nLe voyage du 15/12 : en couple ?");
  expect(() => maisonQuestionsPrompt("  ", "Revue")).toThrow("aucune question");
  expect(() => maisonQuestionsPrompt("x".repeat(4_001), "Revue")).toThrow("trop longues");
});

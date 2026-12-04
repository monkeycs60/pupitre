import { expect, test } from "bun:test";
import {
  DEFAULT_ACTION_FORMAT,
  actionFormat,
  actionFormatPreamble,
  withActionFormat,
} from "../src/response-format";

test("un réglage absent retombe entièrement sur les défauts", () => {
  expect(actionFormat(null)).toEqual(DEFAULT_ACTION_FORMAT);
  expect(actionFormat({})).toEqual(DEFAULT_ACTION_FORMAT);
});

test("les intitulés sont normalisés en majuscules et dédoublonnés", () => {
  expect(actionFormat({ todoHeadings: ["todo", " TODO ", "à faire"] }).todoHeadings)
    .toEqual(["TODO", "À FAIRE"]);
});

test("une liste vide ne désactive pas la détection", () => {
  expect(actionFormat({ todoHeadings: [] }).todoHeadings)
    .toEqual(DEFAULT_ACTION_FORMAT.todoHeadings);
  expect(actionFormat({ followUpHeadings: ["   "] }).followUpHeadings)
    .toEqual(DEFAULT_ACTION_FORMAT.followUpHeadings);
});

test("le premier intitulé est celui demandé à l'agent", () => {
  const preamble = actionFormatPreamble(
    actionFormat({ todoHeadings: ["Actions"], followUpHeadings: ["Idées"] }),
  );
  expect(preamble).toContain("*ACTIONS*");
  expect(preamble).toContain("*IDÉES*");
});

test("les rapports longs deviennent un Markdown publié, rendu nativement", () => {
  const preamble = actionFormatPreamble(DEFAULT_ACTION_FORMAT);
  expect(preamble).toContain("fichier Markdown écrit dans /tmp");
  expect(preamble).toContain("> [!TIP] Verdict");
  expect(preamble).toContain("<details><summary>");
  expect(preamble).toContain("![Après](media/apres.mp4");
  expect(preamble).toContain("HTML autonome reste pour une mise en page sur mesure");
  expect(preamble).toContain("dans /tmp");
  expect(preamble).toContain("publish_document");
  expect(preamble).toContain("chemin depuis la racine de son dépôt");
  expect(preamble).toContain("Un simple lien local ne constitue pas une livraison");
});

test("une demande qui se dessine reçoit un schéma légendé", () => {
  const preamble = actionFormatPreamble(DEFAULT_ACTION_FORMAT);
  expect(preamble).toContain("joins toujours un");
  expect(preamble).toContain("schéma légendé");
  expect(preamble).toContain("une photo de l'utilisateur ou une notice lue");
});

test("une décision remontée arrive recommandée et notée", () => {
  const preamble = actionFormatPreamble(DEFAULT_ACTION_FORMAT);
  expect(preamble).toContain("ne remonte que les");
  expect(preamble).toContain("★ patch minimal 8/10 OU refonte du module 4/10");
  expect(preamble).toContain("marquée ★");
});

test("la consigne suit la demande utilisateur, qui reste en tête du message", () => {
  const prompt = withActionFormat("corrige le bug", DEFAULT_ACTION_FORMAT);
  expect(prompt.startsWith("corrige le bug\n\n[Format de réponse — Pupitre]\n")).toBe(true);
  expect(prompt.endsWith("jamais par son nom seul : Pupitre en fait un lien qui l'ouvre dans VS Code.")).toBe(true);
});

test("désactivé, le prompt part intact", () => {
  expect(withActionFormat("corrige le bug", { ...DEFAULT_ACTION_FORMAT, enabled: false }))
    .toBe("corrige le bug");
});

test("le rappel de longueur est éteint par défaut et la cible reste bornée", () => {
  expect(actionFormat({}).lengthReminder).toBe(false);
  expect(actionFormat({ lengthTargetWords: 5 }).lengthTargetWords).toBe(40);
  expect(actionFormat({ lengthTargetWords: 5000 }).lengthTargetWords).toBe(600);
  expect(actionFormat({ lengthTargetWords: "beaucoup" }).lengthTargetWords).toBe(120);
  expect(actionFormatPreamble(DEFAULT_ACTION_FORMAT)).not.toContain("Longueur :");
});

test("le rappel de longueur porte la cible et exclut les blocs d'actions", () => {
  const preamble = actionFormatPreamble(actionFormat({ lengthReminder: true, lengthTargetWords: 150 }));
  expect(preamble).toContain("hors blocs *TODO* et *FOLLOW-UP*, tableaux et code, vise 150 mots");
  expect(preamble).toContain("Il dépasse 300 mots seulement");
  expect(preamble).not.toContain("\n\n");
});

test("le rappel de longueur s'envoie seul quand les blocs d'actions sont coupés", () => {
  const prompt = withActionFormat(
    "corrige le bug",
    actionFormat({ enabled: false, lengthReminder: true }),
  );
  expect(prompt.startsWith("corrige le bug\n\n[Format de réponse — Pupitre]\nLongueur : le corps de la réponse, hors tableaux et code")).toBe(true);
  expect(prompt).not.toContain("Termine par un bloc");
});

test("les composants Pupitre UI sont proposés à chaque tour sans ligne vide", () => {
  const preamble = actionFormatPreamble(actionFormat(undefined));
  expect(preamble).toContain("```pupitre-ui");
  for (const type of ["list", "compare", "choice"]) expect(preamble).toContain(`${type} {`);
  for (const type of ["cards", "gallery", "chart", "stats"]) expect(preamble).toContain(type);
  expect(preamble).not.toContain("swipe");
  expect(preamble).not.toContain("\n\n");
});

test("une fiche demande deux sources de notes du public et trois à six points forts et faibles", () => {
  const preamble = actionFormatPreamble(actionFormat(undefined));
  expect(preamble).toContain("de deux sources du public");
  expect(preamble).toContain("trois à six chacun");
  expect(preamble).toContain("badge donne le courant de l'auteur");
  expect(preamble).toContain("puis la position de l'auteur");
});

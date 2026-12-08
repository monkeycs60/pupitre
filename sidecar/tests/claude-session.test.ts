import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { askClaudeSideQuestion, disableClaudeRemoteControl, enableClaudeRemoteControl, prewarmClaudeTurn, runClaudeTurn } from "../src/adapters/claude";
import { claudeSessions } from "../src/adapters/claude-session";
import type { AppEvent } from "../src/events";
import type { RemoteControlState, TurnOptions } from "../src/adapters/types";

/**
 * Le CLI encaisse plusieurs tours sur un seul process tant que stdin reste
 * ouvert. Ces tests comptent les LANCEMENTS, pas les tours : c'est le seul
 * moyen de distinguer une session réutilisée d'une session rejouée par `-r`.
 */

let dir: string;
let pidsFile: string;
let argsFile: string;

const lignes = (path: string): string[] =>
  existsSync(path)
    ? readFileSync(path, "utf8").split("\n").filter((l) => l.trim() !== "")
    : [];

/** Nombre de process `claude` réellement lancés depuis le début du test. */
const lancements = (): number => lignes(pidsFile).length;

function options(overrides: Partial<TurnOptions> = {}): TurnOptions {
  return {
    cwd: dir,
    model: "haiku",
    prompt: "salut",
    cliSessionId: null,
    permissionMode: "default",
    images: [],
    ...overrides,
  };
}

async function tour(overrides: Partial<TurnOptions> = {}): Promise<AppEvent[]> {
  const events: AppEvent[] = [];
  await runClaudeTurn(options(overrides), (event) => events.push(event));
  return events;
}

const etat = (events: AppEvent[]): AppEvent | undefined =>
  events.findLast((event) => event.type === "status");

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pupitre-session-"));
  pidsFile = join(dir, "pids");
  argsFile = join(dir, "args");
  process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude-persistent");
  process.env.FAKE_PERSISTENT_PIDS = pidsFile;
  process.env.FAKE_PERSISTENT_ARGS = argsFile;
  delete process.env.PUPITRE_CLAUDE_PERSISTENT;
});

afterEach(() => {
  claudeSessions.shutdown();
  delete process.env.PUPITRE_CLAUDE_BIN;
  delete process.env.FAKE_PERSISTENT_PIDS;
  delete process.env.FAKE_PERSISTENT_ARGS;
  delete process.env.PUPITRE_CLAUDE_PERSISTENT;
});

test("un second tour réutilise le process du premier", async () => {
  const premier = await tour();
  expect(etat(premier)).toEqual({ type: "status", state: "done" });
  expect(premier).toContainEqual({
    type: "session", provider: "claude", cliSessionId: "S-persistant", model: "faux",
  });
  expect(lancements()).toBe(1);

  const second = await tour({ cliSessionId: "S-persistant" });
  expect(etat(second)).toEqual({ type: "status", state: "done" });
  expect(lancements()).toBe(1);
  expect(claudeSessions.size()).toBe(1);
});

test("le process réutilisé ne reçoit pas de `-r` : il est déjà dans la session", async () => {
  await tour();
  await tour({ cliSessionId: "S-persistant" });

  expect(lignes(argsFile)).not.toContain("-r");
});

test("un process gardé qui meurt sans répondre au tour suivant le laisse repartir sur un process neuf", async () => {
  process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude-dies-next-turn");
  expect(etat(await tour())).toEqual({ type: "status", state: "done" });

  const second = await tour({ cliSessionId: "S-persistant" });

  expect(etat(second)).toEqual({ type: "status", state: "done" });
  expect(second.filter((event) => event.type === "status" && event.state === "running")).toHaveLength(1);
  expect(second.some((event) => event.type === "status" && event.state === "error")).toBe(false);
  expect(lancements()).toBe(2);
  expect(lignes(argsFile)).toContain("S-persistant");
});

test("un process neuf qui meurt sans répondre reste une erreur, sans nouvel essai", async () => {
  process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude-dies-next-turn");
  await tour();
  await tour({ cliSessionId: "S-persistant" });
  expect(lancements()).toBe(2);

  claudeSessions.shutdown();
  process.env.PUPITRE_CLAUDE_BIN = "/bin/true";
  const events = await tour({ cliSessionId: "S-persistant" });

  expect(etat(events)).toEqual(expect.objectContaining({ type: "status", state: "error" }));
  expect(lancements()).toBe(2);
});

test("une session inconnue est reprise par `-r` sur un process neuf", async () => {
  await tour({ cliSessionId: "S-deja-close" });

  expect(lancements()).toBe(1);
  const args = lignes(argsFile);
  expect(args).toContain("-r");
  expect(args).toContain("S-deja-close");
});

test("une copie part de la session source, sans process préchauffé ni reprise ensuite", async () => {
  prewarmClaudeTurn(options());
  expect(etat(await tour({ forkFrom: "S-source" }))).toEqual({ type: "status", state: "done" });

  const args = lignes(argsFile);
  const at = args.indexOf("-r");
  expect(args.slice(at, at + 3)).toEqual(["-r", "S-source", "--fork-session"]);
  const deadline = Date.now() + 3_000;
  while (lancements() < 2 && Date.now() < deadline) await Bun.sleep(10);
  expect(lancements()).toBe(2);

  await tour({ cliSessionId: "S-persistant" });
  expect(lancements()).toBe(2);
});

test("une copie déjà née reprend sa propre session, pas celle de la source", async () => {
  await tour({ cliSessionId: "S-copie", forkFrom: "S-source" });

  const args = lignes(argsFile);
  expect(args).toContain("S-copie");
  expect(args).not.toContain("--fork-session");
});

test("sans process persistant, une copie part aussi de la session source", async () => {
  process.env.PUPITRE_CLAUDE_PERSISTENT = "0";
  process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude-persistent");
  const controller = new AbortController();
  const running = runClaudeTurn(options({ forkFrom: "S-source", signal: controller.signal }), () => {});
  const limite = performance.now() + 3_000;
  while (!lignes(argsFile).includes("--fork-session") && performance.now() < limite) await Bun.sleep(20);
  controller.abort();
  await running.catch(() => {});
  expect(lignes(argsFile)).toContain("--fork-session");
});

test("un changement de modèle relance le process, qui porte l'ancien", async () => {
  await tour();
  expect(lancements()).toBe(1);

  await tour({ cliSessionId: "S-persistant", model: "opus" });

  expect(lancements()).toBe(2);
  expect(lignes(argsFile)).toContain("-r");
});

test("l'arrêt du sidecar ferme les process persistants", async () => {
  await tour();
  const pid = Number(lignes(pidsFile)[0]);
  expect(() => process.kill(pid, 0)).not.toThrow();

  claudeSessions.shutdown();
  expect(claudeSessions.size()).toBe(0);

  const limite = performance.now() + 3_000;
  let mort = false;
  while (performance.now() < limite && !mort) {
    try {
      process.kill(pid, 0);
      await new Promise((resolve) => setTimeout(resolve, 50));
    } catch {
      mort = true;
    }
  }
  expect(mort).toBe(true);
}, 10_000);

test("PUPITRE_CLAUDE_PERSISTENT=0 rétablit un process par tour", async () => {
  process.env.PUPITRE_CLAUDE_PERSISTENT = "0";

  await tour();
  await tour({ cliSessionId: "S-persistant" });

  expect(lancements()).toBe(2);
  expect(claudeSessions.size()).toBe(0);
});

test("un `result` émis pendant que le message attend en file ne clôt pas le tour", async () => {
  process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude-orphan-result");

  const events = await tour({ cliSessionId: "S-orphelin" });

  expect(events).toContainEqual({ type: "text-final", text: "vraie reponse" });
  expect(events.filter((event) => event.type === "status")).toEqual([
    { type: "status", state: "running" },
    { type: "status", state: "done" },
  ]);
});

test("PUPITRE_CLAUDE_PERSISTENT=0 attend aussi le `result` du message envoyé", async () => {
  process.env.PUPITRE_CLAUDE_PERSISTENT = "0";
  process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude-orphan-result");

  const events = await tour({ cliSessionId: "S-orphelin" });

  expect(events).toContainEqual({ type: "text-final", text: "vraie reponse" });
  expect(events.filter((event) => event.type === "status")).toEqual([
    { type: "status", state: "running" },
    { type: "status", state: "done" },
  ]);
});

async function attendre(condition: () => boolean, limiteMs = 3_000): Promise<void> {
  const limite = performance.now() + limiteMs;
  while (!condition() && performance.now() < limite) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function vivant(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("un tour ponctuel arrête son process dès le résultat, sans outil ni session écrite", async () => {
  const events = await tour({ oneShot: true });

  expect(etat(events)).toEqual({ type: "status", state: "done" });
  expect(claudeSessions.size()).toBe(0);
  const args = readFileSync(argsFile, "utf8").split("\n");
  expect(args[args.indexOf("--tools") + 1]).toBe("");
  expect(args).toContain("--no-session-persistence");
  const pid = Number(lignes(pidsFile)[0]);
  await attendre(() => !vivant(pid), 3_000);
  expect(vivant(pid)).toBe(false);
}, 10_000);

test("une réaction du CLI entre deux tours ouvre un tour autonome", async () => {
  process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude-background");
  process.env.FAKE_BACKGROUND_REACT = "1";
  const autonome: AppEvent[] = [];
  let ouvertures = 0;
  try {
    const premier = await tour({
      openAutonomousTurn: () => {
        ouvertures += 1;
        return (event) => autonome.push(event);
      },
    });
    expect(etat(premier)).toEqual({ type: "status", state: "done" });

    await attendre(() => autonome.some((event) => event.type === "status"));
    expect(ouvertures).toBe(1);
    expect(autonome).toEqual([
      {
        type: "background-task",
        status: "completed",
        summary: "Background command \"recette\" completed (exit code 0)",
      },
      { type: "text-final", text: "recette finie" },
      { type: "status", state: "done" },
    ]);
  } finally {
    delete process.env.FAKE_BACKGROUND_REACT;
  }
});

test("annuler un tour autonome tue le process et clôt le tour", async () => {
  process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude-background");
  process.env.FAKE_BACKGROUND_REACT = "1";
  const autonome: AppEvent[] = [];
  try {
    await tour({
      openAutonomousTurn: ({ cancel }) => (event) => {
        autonome.push(event);
        if (event.type === "background-task") cancel();
      },
    });
    await attendre(() => autonome.some((event) => event.type === "status"));

    expect(autonome.at(-1)).toEqual({ type: "status", state: "error", error: "annulé" });
    expect(claudeSessions.size()).toBe(0);
  } finally {
    delete process.env.FAKE_BACKGROUND_REACT;
  }
});

test("une tâche de fond en cours garde le process au-delà du délai d'inactivité", async () => {
  process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude-background");
  process.env.PUPITRE_CLAUDE_IDLE_MS = "100";
  process.env.PUPITRE_CLAUDE_BACKGROUND_MAX_MS = "600";
  try {
    await tour();
    const pid = Number(lignes(pidsFile)[0]);

    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(vivant(pid)).toBe(true);

    await attendre(() => !vivant(pid), 3_000);
    expect(vivant(pid)).toBe(false);
  } finally {
    delete process.env.PUPITRE_CLAUDE_IDLE_MS;
    delete process.env.PUPITRE_CLAUDE_BACKGROUND_MAX_MS;
  }
}, 10_000);

test("sans tâche de fond, le process part après le délai d'inactivité", async () => {
  process.env.PUPITRE_CLAUDE_IDLE_MS = "100";
  try {
    await tour();
    const pid = Number(lignes(pidsFile)[0]);

    await attendre(() => !vivant(pid), 3_000);
    expect(vivant(pid)).toBe(false);
  } finally {
    delete process.env.PUPITRE_CLAUDE_IDLE_MS;
  }
}, 10_000);

test("un process préchauffé sert le premier tour de même forme, sans second lancement", async () => {
  prewarmClaudeTurn(options({ oneShot: true }));
  await attendre(() => lancements() === 1, 3_000);
  expect(claudeSessions.size()).toBe(1);

  const events = await tour({ oneShot: true });
  expect(etat(events)).toEqual({ type: "status", state: "done" });
  expect(lancements()).toBe(1);
  expect(claudeSessions.size()).toBe(0);
}, 10_000);

test("un tour d'une autre forme ignore le process préchauffé", async () => {
  prewarmClaudeTurn(options({ oneShot: true, model: "sonnet" }));
  await attendre(() => lancements() === 1, 3_000);

  const events = await tour({ oneShot: true });
  expect(etat(events)).toEqual({ type: "status", state: "done" });
  expect(lancements()).toBe(2);
  expect(claudeSessions.size()).toBe(1);
}, 10_000);

test("le nom de session part au lancement et un nouveau titre ne relance pas le process", async () => {
  await tour({ sessionName: "Premier titre" });
  await tour({ cliSessionId: "S-persistant", sessionName: "Titre régénéré" });

  expect(lancements()).toBe(1);
  const args = lignes(argsFile);
  expect(args[args.indexOf("--name") + 1]).toBe("Premier titre");
  expect(args).not.toContain("Titre régénéré");
});

describe("suivi depuis le téléphone", () => {
  let controlsFile: string;
  let etats: RemoteControlState[];
  const hooks = () => ({ onState: (state: RemoteControlState) => { etats.push(state); } });
  const controles = () => lignes(controlsFile).map((ligne) => JSON.parse(ligne).request);
  const rattacher = (overrides: Partial<TurnOptions> = {}) => {
    const { prompt: _prompt, images: _images, cliSessionId: _id, ...base } = options(overrides);
    return enableClaudeRemoteControl({ ...base, cliSessionId: "S-distant" }, hooks());
  };

  beforeEach(() => {
    controlsFile = join(dir, "controls");
    etats = [];
    process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude-remote");
    process.env.FAKE_REMOTE_CONTROLS = controlsFile;
  });

  afterEach(() => {
    delete process.env.FAKE_REMOTE_CONTROLS;
    delete process.env.FAKE_REMOTE_PHONE;
    delete process.env.PUPITRE_CLAUDE_IDLE_MS;
    delete process.env.PUPITRE_CLAUDE_REMOTE_IDLE_MS;
  });

  test("une conversation déjà commencée est reprise par `-r` et inscrite sur claude.ai", async () => {
    const etat = await rattacher();

    expect(etat).toEqual({ state: "connected", url: "https://claude.ai/code/session_faux" });
    expect(etats).toEqual([etat]);
    expect(lancements()).toBe(1);
    expect(lignes(argsFile)).toContain("-r");
    expect(controles()).toEqual([{ subtype: "remote_control", enabled: true }]);
  });

  test("le tour suivant reprend le process rattaché sans le relancer", async () => {
    await rattacher();

    const events = await tour({ cliSessionId: "S-distant", remoteControl: hooks() });

    expect(etat(events)).toEqual({ type: "status", state: "done" });
    expect(lancements()).toBe(1);
    expect(controles()).toHaveLength(1);
  });

  test("un message rejoué depuis stdin n'apparaît pas une seconde fois", async () => {
    const events = await tour({ remoteControl: hooks() });

    expect(events.filter((event) => event.type === "user-message")).toEqual([]);
  });

  test("un message tapé sur claude.ai ouvre un tour autonome qui commence par lui", async () => {
    process.env.FAKE_REMOTE_PHONE = "1";
    const autonome: AppEvent[] = [];
    await enableClaudeRemoteControl(
      {
        ...(({ prompt: _p, images: _i, cliSessionId: _c, ...base }) => base)(options()),
        cliSessionId: "S-distant",
        openAutonomousTurn: () => (event) => autonome.push(event),
      },
      hooks(),
    );

    await attendre(() => autonome.some((event) => event.type === "status"));
    expect(autonome).toEqual([
      { type: "user-message", text: "depuis le téléphone", images: [], remote: true },
      { type: "text-final", text: "vu du téléphone" },
      { type: "status", state: "done" },
    ]);
  });

  test("suivie depuis le téléphone, la session tient au-delà du délai ordinaire", async () => {
    process.env.PUPITRE_CLAUDE_IDLE_MS = "100";
    process.env.PUPITRE_CLAUDE_REMOTE_IDLE_MS = "700";
    await rattacher();
    const pid = Number(lignes(pidsFile)[0]);

    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(vivant(pid)).toBe(true);

    await attendre(() => !vivant(pid), 3_000);
    expect(vivant(pid)).toBe(false);
    expect(etats.at(-1)).toEqual({ state: "offline" });
  }, 10_000);

  test("couper le suivi pendant l'inscription oblige à réinscrire ensuite", async () => {
    const enCours = rattacher();
    disableClaudeRemoteControl("S-distant");

    expect(await enCours).toEqual({ state: "offline" });
    expect(await rattacher()).toEqual({ state: "connected", url: "https://claude.ai/code/session_faux" });
    expect(controles().map((controle) => controle.enabled)).toEqual([true, false, true]);
  });

  test("une conversation rangée libère son process inoccupé", async () => {
    await rattacher();
    const pid = Number(lignes(pidsFile)[0]);

    claudeSessions.retire("S-distant");

    expect(claudeSessions.size()).toBe(0);
    await attendre(() => !vivant(pid), 3_000);
    expect(vivant(pid)).toBe(false);
  }, 10_000);

  test("arrêter le suivi désinscrit la session et rend le délai ordinaire", async () => {
    process.env.PUPITRE_CLAUDE_REMOTE_IDLE_MS = "60000";
    await rattacher();
    const pid = Number(lignes(pidsFile)[0]);
    process.env.PUPITRE_CLAUDE_IDLE_MS = "100";

    disableClaudeRemoteControl("S-distant");

    await attendre(() => controles().length === 2);
    expect(controles().at(-1)).toEqual({ subtype: "remote_control", enabled: false });
    await attendre(() => !vivant(pid), 3_000);
    expect(vivant(pid)).toBe(false);
  }, 10_000);
});

describe("question à part (/btw)", () => {
  let controlsFile: string;
  const demander = (question: string, history: Array<{ question: string; response: string }> = []) => {
    const { prompt: _prompt, images: _images, cliSessionId: _id, ...base } = options();
    return askClaudeSideQuestion({ ...base, cliSessionId: "S-btw" }, question, history);
  };
  const demandes = () => lignes(controlsFile).map((ligne) => JSON.parse(ligne).request);

  beforeEach(() => {
    controlsFile = join(dir, "controls");
    process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude-btw");
    process.env.FAKE_BTW_CONTROLS = controlsFile;
  });

  afterEach(() => {
    for (const name of ["FAKE_BTW_CONTROLS", "FAKE_BTW_TURN", "FAKE_BTW_ERROR", "FAKE_BTW_DIE"]) delete process.env[name];
  });

  test("répond pendant le premier tour, sur le même process et sans rien ajouter au tour", async () => {
    process.env.FAKE_BTW_TURN = "1";
    const events: AppEvent[] = [];
    const tourEnCours = runClaudeTurn(options(), (event) => events.push(event));
    const limite = performance.now() + 3_000;
    while (!events.some((event) => event.type === "session") && performance.now() < limite) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    expect(await demander("où en es-tu ?")).toBe("réponse à part");
    expect(etat(events)).toEqual({ type: "status", state: "running" });

    await tourEnCours;
    expect(lancements()).toBe(1);
    expect(events.filter((event) => event.type === "text-final")).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain("réponse à part");
  });

  test("reprend une conversation refermée avec `-r`, et le tour suivant réutilise ce process", async () => {
    const history = [{ question: "avant ?", response: "oui" }];
    expect(await demander("et après ?", history)).toBe("réponse à part");
    expect(demandes()).toEqual([{ subtype: "side_question", question: "et après ?", history }]);
    expect(lignes(argsFile)).toContain("-r");

    expect(etat(await tour({ cliSessionId: "S-btw" }))).toEqual({ type: "status", state: "done" });
    expect(lancements()).toBe(1);
  });

  test("une question rend la main au délai d'inactivité ordinaire", async () => {
    process.env.PUPITRE_CLAUDE_IDLE_MS = "100";
    await demander("encore là ?");
    const limite = performance.now() + 3_000;
    while (claudeSessions.size() > 0 && performance.now() < limite) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    delete process.env.PUPITRE_CLAUDE_IDLE_MS;
    expect(claudeSessions.size()).toBe(0);
  });

  test("un refus du CLI et un process mort rendent tous deux une erreur", async () => {
    process.env.FAKE_BTW_ERROR = "1";
    await expect(demander("refusée ?")).rejects.toThrow("refus simulé");
    claudeSessions.shutdown();

    process.env.FAKE_BTW_DIE = "1";
    await expect(demander("morte ?")).rejects.toThrow("process Claude arrêté");
  });
});

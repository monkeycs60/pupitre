import type { AppEvent } from "../events";
import type { MediaAttachment } from "../events";
import type { PupitreTarget } from "../pupitre";
import type { FilesystemScope } from "../access";

export interface TurnOptions {
  cwd: string;
  model: string;
  effort?: string;
  speed?: string;
  prompt: string;
  cliSessionId: string | null; // null = premier tour
  forkFrom?: string;
  permissionMode: string;
  filesystemScope?: FilesystemScope;
  /**
   * Racines à ouvrir en plus de `cwd`. Une conversation qui vit dans un
   * worktree a besoin du dépôt principal : son `.git` n'est qu'un fichier
   * « gitdir: … » qui y renvoie, et sans lui plus aucune commande git ne
   * fonctionne depuis le worktree.
   */
  extraWorkspaceRoots?: string[];
  /** Sandbox Codex. */
  sandboxMode?: "read-only" | "workspace-write" | "danger-full-access";
  images: string[]; // chemins absolus d'images jointes par l'utilisateur
  attachments?: MediaAttachment[];
  signal?: AbortSignal;
  /** Bridge natif toujours attaché aux conversations principales. */
  pupitre?: PupitreTarget;
  /**
   * Définitions des serveurs MCP retenus par le projet. Absent = aucun filtre,
   * le CLI charge ce que l'utilisateur a configuré. Présent (même vide) = seuls
   * ces serveurs sont chargés, bridge pupitre compris.
   */
  mcpServers?: Record<string, unknown>;
  /**
   * Noms des serveurs MCP retenus, tous providers confondus. Codex ne prend pas
   * de définitions inline : on lui passe `enabled = false` sur tout ce qui n'est
   * pas dans cette liste. Absent = aucun filtre.
   */
  mcpAllowed?: string[];
  /**
   * Génération ponctuelle (Claude) : aucun outil intégré, aucune session écrite
   * sur disque, et le process s'arrête dès le résultat, sans attendre de tour
   * suivant.
   */
  oneShot?: boolean;
  /**
   * `false` (Claude) : session non écrite sur disque, outils conservés. Sans
   * lui, une génération de fond s'ajoute à l'historique Claude du projet.
   */
  persistSession?: boolean;
  /**
   * Appelé par un adaptateur capable d'accepter des précisions pendant le tour.
   * Le runner conserve cette fonction sans exposer au serveur HTTP les ids ou
   * le protocole propres au provider.
   */
  registerSteer?: (steer: SteerFn) => void;
  /**
   * Appelé quand le provider ouvre seul un tour entre deux tours de
   * l'utilisateur, par exemple pour réagir à la fin d'une tâche de fond.
   */
  openAutonomousTurn?: OpenAutonomousTurn;
  /** Claude : conversation suivie depuis claude.ai et l'app mobile (Remote Control). */
  remoteControl?: RemoteControlHooks;
  /**
   * Claude : nom donné à la session au lancement du process. claude.ai l'affiche ;
   * sans lui, il titre la session avec le début du premier message, préambule compris.
   */
  sessionName?: string;
}

export interface SideExchange {
  question: string;
  response: string;
}

export type RemoteControlState =
  | { state: "connected"; url: string }
  | { state: "offline" }
  | { state: "error"; error: string };

export interface RemoteControlHooks {
  onState: (state: RemoteControlState) => void;
}

export interface AutonomousTurnControls {
  steer: SteerFn;
  cancel: () => void;
}

export type OpenAutonomousTurn = (controls: AutonomousTurnControls) => EmitFn;

export type EmitFn = (event: AppEvent) => void;

export interface SteerInput {
  prompt: string;
  images: string[];
}

/**
 * `false` signifie que le tour s'est terminé avant d'accepter le message.
 * `"queued"` : le provider traitera le message après l'étape en cours, dans le même tour.
 */
export type SteerFn = (input: SteerInput) => Promise<boolean | "queued">;

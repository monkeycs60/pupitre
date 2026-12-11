import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const CONFIG_PATH = join(homedir(), ".reasonix", "config.toml");

/**
 * Remplace la valeur de `context_window` dans le bloc `[[providers]]` dont le
 * `name` vaut `provider`. Le reste du fichier, commentaires compris, ne bouge
 * pas ; sans bloc ni ligne `context_window`, le texte revient tel quel.
 */
export function withProviderContextWindow(toml: string, provider: string, tokens: number): string {
  const lines = toml.split("\n");
  let block: { isProvider: boolean; named: boolean; window: number | null } | null = null;
  const replace = () => {
    if (!block?.isProvider || !block.named || block.window === null) return false;
    lines[block.window] = lines[block.window]!.replace(/^(\s*context_window\s*=\s*)[\d_]+/, `$1${tokens}`);
    return true;
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (/^\s*\[/.test(line)) {
      if (replace()) return lines.join("\n");
      block = { isProvider: /^\s*\[\[providers\]\]\s*(#.*)?$/.test(line), named: false, window: null };
      continue;
    }
    if (!block?.isProvider) continue;
    const name = /^\s*name\s*=\s*"([^"]*)"/.exec(line);
    if (name) block.named = name[1] === provider;
    if (/^\s*context_window\s*=\s*[\d_]+/.test(line)) block.window = index;
  }
  return replace() ? lines.join("\n") : toml;
}

export interface ReasonixConfigFile {
  read: () => string;
  write: (text: string) => void;
}

const CONFIG_FILE: ReasonixConfigFile = {
  read: () => readFileSync(CONFIG_PATH, "utf8"),
  write: (text) => {
    const temporary = `${CONFIG_PATH}.pupitre-${process.pid}`;
    writeFileSync(temporary, text);
    renameSync(temporary, CONFIG_PATH);
  },
};

/**
 * Reasonix compacte une conversation d'après le `context_window` de sa
 * configuration et ne le demande jamais au serveur : chaque `reasonix acp`
 * relit ce fichier à son lancement.
 */
export function syncReasonixContextWindow(
  provider: string,
  tokens: number,
  file: ReasonixConfigFile = CONFIG_FILE,
): boolean {
  try {
    const current = file.read();
    const next = withProviderContextWindow(current, provider, tokens);
    if (next === current) return false;
    file.write(next);
    console.log(`[reasonix] context_window de ${provider} réglé sur ${tokens} d'après le serveur`);
    return true;
  } catch (error) {
    console.error(`[reasonix] context_window de ${provider} non synchronisé`, error);
    return false;
  }
}

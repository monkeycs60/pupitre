import { expect, test } from "bun:test";
import { ClaudeUsageRateLimitedError, keychainService, readClaudeUsage, readCredentials } from "../src/adapters/claude-usage";

test("un jeton expiré laisse le relevé vide sans toucher aux identifiants", async () => {
  let requests = 0;
  const usage = await readClaudeUsage(undefined, {
    readAccessToken: () => "expired",
    fetchUsage: async () => {
      requests += 1;
      return new Response(null, { status: 401 });
    },
  });

  expect(requests).toBe(1);
  expect(usage).toBeNull();
});

test("lit les identifiants Claude dans le trousseau macOS quand le fichier manque", async () => {
  const keychain = { claudeAiOauth: { accessToken: "from-keychain" } };
  let keychainReads = 0;
  const readKeychain = async () => {
    keychainReads += 1;
    return keychain;
  };

  expect(await readCredentials("darwin", () => null, readKeychain)).toEqual(keychain);
  expect(await readCredentials("linux", () => null, readKeychain)).toBeNull();
  expect(keychainReads).toBe(1);
});

test("préfère le fichier d'identifiants Claude sur macOS comme sur Linux", async () => {
  const file = { claudeAiOauth: { accessToken: "from-file" } };
  const readKeychain = async () => {
    throw new Error("trousseau interrogé à tort");
  };

  expect(await readCredentials("darwin", () => file, readKeychain)).toEqual(file);
  expect(await readCredentials("linux", () => file, readKeychain)).toEqual(file);
});

test("suffixe le service du trousseau par le dossier de config Claude", () => {
  expect(keychainService({})).toBe("Claude Code-credentials");
  expect(keychainService({ CLAUDE_CONFIG_DIR: "/tmp/claude" })).toMatch(/^Claude Code-credentials-[0-9a-f]{8}$/);
});

test("accepte une lecture asynchrone du jeton Claude", async () => {
  const usage = await readClaudeUsage(undefined, {
    readAccessToken: async () => "valid",
    fetchUsage: async () => Response.json({ seven_day: { utilization: 3 } }),
  });

  expect(usage).toEqual({ seven_day: { utilization: 3 } });
});

test("un 429 du relevé Claude annonce l'heure du prochain essai permis", async () => {
  const read = readClaudeUsage(undefined, {
    readAccessToken: () => "token",
    fetchUsage: async () => new Response("{}", { status: 429, headers: { "retry-after": "150" } }),
    now: () => 1_000,
  });
  await expect(read).rejects.toBeInstanceOf(ClaudeUsageRateLimitedError);
  await expect(read).rejects.toMatchObject({ retryAt: 151_000 });
});

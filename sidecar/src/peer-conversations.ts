export const PEER_INSTANCE_KEY = "peerInstance";

const PEER_PREFIX = "/api/peer/";
const PEER_TIMEOUT_MS = 5_000;
const PEER_IMAGE_TIMEOUT_MS = 30_000;
const LABEL_MAX_LENGTH = 60;
const SHARED_PATH = /^(?:conversation-references|conversations\/[^/]+\/(?:brief|discussion-document|media\/[^/]+))$/;
const IMAGE_PATH = /^conversations\/[^/]+\/media\/[^/]+$/;

export interface PeerInstance {
  url: string;
  label: string;
}

export class PeerInstanceError extends Error {}

export function parsePeerInstance(value: unknown): PeerInstance | null {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new PeerInstanceError("instance jumelle invalide : { url, label } attendu");
  }
  const { url, label } = value as Record<string, unknown>;
  if (typeof url !== "string" || typeof label !== "string") {
    throw new PeerInstanceError("instance jumelle invalide : url et label sont des textes");
  }
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new PeerInstanceError("adresse de l'instance jumelle invalide");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new PeerInstanceError("adresse de l'instance jumelle invalide : http ou https attendu");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new PeerInstanceError("adresse de l'instance jumelle invalide : ni identifiants, ni paramètres");
  }
  const name = label.trim();
  if (!name || name.length > LABEL_MAX_LENGTH) {
    throw new PeerInstanceError(`nom de l'instance jumelle invalide : 1 à ${LABEL_MAX_LENGTH} caractères`);
  }
  return { url: `${parsed.origin}${parsed.pathname.replace(/\/+$/u, "")}`, label: name };
}

export function storedPeerInstance(value: unknown): PeerInstance | null {
  try {
    return parsePeerInstance(value ?? null);
  } catch {
    return null;
  }
}

export function isSharedPath(path: string): boolean {
  return SHARED_PATH.test(path);
}

export function isPeerRequest(pathname: string): boolean {
  return pathname.startsWith(PEER_PREFIX);
}

export function peerReadPath(pathname: string): string | null {
  if (!isPeerRequest(pathname)) return null;
  const shared = pathname.slice(PEER_PREFIX.length);
  return isSharedPath(shared) ? `/api/${shared}` : null;
}

export type PeerAnswer =
  | { status: number; body: unknown }
  | { image: ArrayBuffer; contentType: string };

export async function fetchFromPeer(
  peer: PeerInstance,
  sharedPath: string,
  search: string,
  fetcher: typeof fetch = fetch,
): Promise<PeerAnswer> {
  if (!isSharedPath(sharedPath)) throw new Error("chemin non partagé");
  const image = IMAGE_PATH.test(sharedPath);
  const response = await fetcher(`${peer.url}${PEER_PREFIX}${sharedPath}${search}`, {
    headers: { accept: image ? "image/*, application/json" : "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(image ? PEER_IMAGE_TIMEOUT_MS : PEER_TIMEOUT_MS),
  });
  const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim() ?? "";
  if (image && response.ok && contentType.startsWith("image/")) {
    return { image: await response.arrayBuffer(), contentType };
  }
  const body: unknown = await response.json().catch(() => ({ error: `réponse illisible (${response.status})` }));
  return { status: response.status, body };
}

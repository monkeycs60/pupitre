/**
 * Recherche d'images vérifiées pour les composants Pupitre UI : couvertures
 * Open Library, jaquettes et captures Steam, vignettes Wikipédia. Chaque URL
 * rendue a répondu en image : l'agent n'a plus à en deviner une.
 */

export type ImageKind = "book" | "game" | "repo" | "any" | "page";

export interface ImageResult {
  source: "openlibrary" | "steam" | "github" | "wikipedia" | "page";
  title: string;
  subtitle: string | null;
  image: string;
  page: string;
  screenshots?: string[];
}

export interface ImageSearchOptions {
  kind?: ImageKind;
  /** Auteur d'un livre : affine Open Library, jamais envoyé à Wikipédia qui trouverait sa page. */
  author?: string | null;
  lang?: "fr" | "en";
  limit?: number;
  screenshots?: boolean;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const HEADERS = { "user-agent": "Pupitre/1.0 (recherche d'images)", accept: "application/json" };
const DEFAULT_TIMEOUT = 6_000;
const MAX_SCREENSHOTS = 6;

type Fetch = typeof fetch;

async function getJson(fetcher: Fetch, url: string, timeoutMs: number): Promise<any> {
  const response = await fetcher(url, { headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`${response.status} sur ${new URL(url).hostname}`);
  return response.json();
}

/** Une URL n'est rendue que si elle répond 200 avec un type image. */
async function isImage(fetcher: Fetch, url: string, timeoutMs: number): Promise<boolean> {
  try {
    const response = await fetcher(url, { method: "HEAD", headers: { "user-agent": HEADERS["user-agent"] }, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
    return response.ok && (response.headers.get("content-type") ?? "").startsWith("image/");
  } catch {
    return false;
  }
}

const ISBN = /^(?:97[89])?\d{9}[\dXx]$/u;

async function openLibrary(fetcher: Fetch, query: string, limit: number, timeoutMs: number): Promise<ImageResult[]> {
  const compact = query.replace(/[\s-]/gu, "");
  if (ISBN.test(compact)) {
    return [{
      source: "openlibrary",
      title: compact,
      subtitle: null,
      image: `https://covers.openlibrary.org/b/isbn/${compact}-M.jpg?default=false`,
      page: `https://openlibrary.org/isbn/${compact}`,
    }];
  }
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=${limit * 2}&fields=title,author_name,first_publish_year,cover_i,key`;
  const data = await getJson(fetcher, url, timeoutMs);
  return (Array.isArray(data?.docs) ? data.docs : [])
    .filter((doc: any) => typeof doc.cover_i === "number" && doc.cover_i > 0)
    .map((doc: any): ImageResult => ({
      source: "openlibrary",
      title: String(doc.title),
      subtitle: [doc.author_name?.[0], doc.first_publish_year].filter(Boolean).join(" · ") || null,
      image: `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg`,
      page: `https://openlibrary.org${doc.key}`,
    }));
}

function steamHeader(id: number): string {
  return `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${id}/header.jpg`;
}

async function steam(fetcher: Fetch, query: string, lang: string, timeoutMs: number, withScreenshots: boolean): Promise<ImageResult[]> {
  const url = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(query)}&l=${lang === "fr" ? "french" : "english"}&cc=FR`;
  const data = await getJson(fetcher, url, timeoutMs);
  const results: ImageResult[] = (Array.isArray(data?.items) ? data.items : [])
    .filter((item: any) => typeof item.id === "number")
    .map((item: any): ImageResult => ({
      source: "steam",
      title: String(item.name),
      subtitle: null,
      image: steamHeader(item.id),
      page: `https://store.steampowered.com/app/${item.id}`,
    }));
  const first = results[0];
  if (withScreenshots && first) {
    const id = first.page.split("/").at(-1);
    try {
      const details = await getJson(fetcher, `https://store.steampowered.com/api/appdetails?appids=${id}&l=${lang === "fr" ? "french" : "english"}`, timeoutMs);
      const shots = details?.[id!]?.data?.screenshots;
      if (Array.isArray(shots)) {
        first.screenshots = shots.slice(0, MAX_SCREENSHOTS).map((shot: any) => String(shot.path_thumbnail ?? shot.path_full)).filter((value: string) => value.startsWith("https://"));
      }
    } catch { /* captures facultatives : la jaquette suffit */ }
  }
  return results;
}

function words(value: string): string[] {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 2);
}

/** Une page Wikipédia ne vaut que si son titre est bien celui cherché : « Node.js » n'illustre pas « Next.js ». */
export function titleMatches(pageTitle: string, query: string): boolean {
  const title = words(pageTitle.replace(/\(.*?\)/gu, ""));
  if (title.length === 0) return false;
  const asked = new Set(words(query));
  return title.filter((word) => asked.has(word)).length / title.length >= 0.6;
}

async function github(fetcher: Fetch, query: string, timeoutMs: number): Promise<ImageResult[]> {
  const slug = query.match(/(?:github\.com\/)?([\w.-]+\/[\w.-]+)/u)?.[1];
  const headers = { ...HEADERS, accept: "application/vnd.github+json" };
  const repos: any[] = slug
    ? [await (await fetcher(`https://api.github.com/repos/${slug}`, { headers, signal: AbortSignal.timeout(timeoutMs) })).json()]
    : ((await (await fetcher(`https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&per_page=3`, { headers, signal: AbortSignal.timeout(timeoutMs) })).json())?.items ?? []);
  return repos
    .filter((repo) => typeof repo?.full_name === "string")
    .map((repo): ImageResult => ({
      source: "github",
      title: repo.full_name,
      subtitle: typeof repo.stargazers_count === "number" ? `${repo.stargazers_count} étoiles${repo.description ? ` · ${repo.description}` : ""}` : null,
      image: `https://opengraph.githubassets.com/1/${repo.full_name}`,
      page: String(repo.html_url ?? `https://github.com/${repo.full_name}`),
    }));
}

/** Les vignettes de recherche font 60 px ; Wikimedia ne sert que des largeurs fixes, dont 330 px. */
function widerThumbnail(url: string): string {
  const absolute = url.startsWith("//") ? `https:${url}` : url;
  return absolute.replace(/\/(\d+)px-/u, "/330px-").replace(/\?.*$/u, "");
}

const PERSON = /(?<!\p{L})(écrivain|écrivaine|auteur|autrice|romancier|romancière|poète|scénariste|réalisateur|réalisatrice|acteur|actrice|chanteur|chanteuse|musicien|philosophe|journaliste|illustrateur|dessinateur|personnalité|homme politique|femme politique|writer|author|novelist|poet|screenwriter|director|actor|actress|singer|musician|politician|illustrator)(?!\p{L})/iu;

async function wikipedia(fetcher: Fetch, query: string, lang: string, limit: number, timeoutMs: number, kind: ImageKind = "any"): Promise<ImageResult[]> {
  const url = `https://${lang}.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(query)}&limit=${limit * 2}`;
  const data = await getJson(fetcher, url, timeoutMs);
  return (Array.isArray(data?.pages) ? data.pages : [])
    .filter((page: any) => typeof page?.thumbnail?.url === "string" && titleMatches(String(page.title), query))
    .filter((page: any) => kind !== "book" || !PERSON.test(String(page.description ?? "")))
    .map((page: any): ImageResult => ({
      source: "wikipedia",
      title: String(page.title),
      subtitle: typeof page.description === "string" ? page.description : null,
      image: widerThumbnail(page.thumbnail.url),
      page: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(page.key))}`,
    }));
}

const PLAN: Record<ImageKind, Array<"openlibrary" | "steam" | "github" | "wikipedia">> = {
  book: ["openlibrary", "wikipedia"],
  game: ["steam", "wikipedia"],
  repo: ["github", "wikipedia"],
  any: ["wikipedia"],
  page: [],
};

export async function findImages(query: string, options: ImageSearchOptions = {}): Promise<{ results: ImageResult[]; errors: string[] }> {
  const fetcher = options.fetch ?? fetch;
  const kind = options.kind ?? "any";
  const lang = options.lang ?? "fr";
  const limit = Math.min(5, Math.max(1, options.limit ?? 3));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT;
  const errors: string[] = [];
  const results: ImageResult[] = [];
  for (const source of PLAN[kind]) {
    if (results.length >= limit) break;
    try {
      const found = source === "openlibrary"
        ? await openLibrary(fetcher, [query, options.author].filter(Boolean).join(" "), limit, timeoutMs)
        : source === "steam"
          ? await steam(fetcher, query, lang, timeoutMs, options.screenshots === true)
          : source === "github"
            ? await github(fetcher, query, timeoutMs)
            : await wikipedia(fetcher, query, lang, limit, timeoutMs, kind);
      const checked = await Promise.all(found.slice(0, limit * 2).map(async (result) => (await isImage(fetcher, result.image, timeoutMs) ? result : null)));
      for (const result of checked) {
        if (result && results.length < limit && !results.some((known) => known.image === result.image)) results.push(result);
      }
    } catch (error) {
      errors.push(`${source} : ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { results, errors };
}

export function describeImages(query: string, found: { results: ImageResult[]; errors: string[] }): string {
  if (found.results.length === 0) {
    return [`Aucune image vérifiée pour « ${query} ». Omets l'image : Pupitre affiche l'initiale du titre.`, ...found.errors].join("\n");
  }
  return [
    `Images vérifiées pour « ${query} » (à reprendre telles quelles dans "image" ou "src") :`,
    ...found.results.map((result, index) => [
      `${index + 1}. ${result.title}${result.subtitle ? ` — ${result.subtitle}` : ""} [${result.source}]`,
      `   image : ${result.image}`,
      `   page : ${result.page}`,
      ...(result.screenshots?.length ? [`   captures : ${result.screenshots.join(" ")}`] : []),
    ].join("\n")),
  ].join("\n");
}

const PAGE_BYTES = 600_000;
const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|.*\.local$|.*\.internal$)/iu;

/** Image d'aperçu (og:image) d'une page publique citée par l'agent : affiche, jaquette, visuel du produit. */
export async function pageImage(page: string, fetcher: Fetch = fetch, timeoutMs = DEFAULT_TIMEOUT): Promise<ImageResult | null> {
  let url: URL;
  try {
    url = new URL(page);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || PRIVATE_HOST.test(url.hostname)) return null;
  try {
    const response = await fetcher(url.href, {
      headers: { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) Pupitre/1.0", accept: "text/html" },
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok || !(response.headers.get("content-type") ?? "").includes("html")) return null;
    const html = (await response.text()).slice(0, PAGE_BYTES);
    const tags = html.match(/<meta\b[^>]*>/giu) ?? [];
    const tag = ["og:image:secure_url", "og:image", "twitter:image"]
      .map((name) => tags.find((meta) => new RegExp(`(?:property|name)\\s*=\\s*["']${name.replace(/[.]/gu, "\\$&")}["']`, "iu").test(meta)))
      .find(Boolean);
    const content = tag?.match(/content\s*=\s*["']([^"']+)["']/iu)?.[1]?.replace(/&amp;/gu, "&");
    if (!content) return null;
    const image = new URL(content, url).href;
    if (!image.startsWith("https://")) return null;
    const title = html.match(/<title[^>]*>([^<]{1,200})<\/title>/iu)?.[1]?.trim() ?? url.hostname;
    return { source: "page", title, subtitle: null, image, page: url.href };
  } catch {
    return null;
  }
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_LIMIT = 500;
const cache = new Map<string, { at: number; result: Promise<ImageResult | null> }>();

type Search = (query: string, options: ImageSearchOptions) => Promise<{ results: ImageResult[]; errors: string[] }>;

async function lookup(query: string, kind: ImageKind, page: string | null, search: Search, readPage: typeof pageImage, author: string | null): Promise<ImageResult | null> {
  const fromPage = () => (page ? readPage(page) : Promise.resolve(null));
  if (kind === "page") return fromPage();
  const fromSearch = () => search(query, { kind, limit: 1, author }).then((found) => found.results[0] ?? null).catch(() => null);
  if (kind === "any") return (await fromPage()) ?? fromSearch();
  return (await fromSearch()) ?? fromPage();
}

/**
 * Première image vérifiée pour un titre, mise en cache : l'écran la demande à
 * chaque affichage. Pour un film ou un produit (any), l'aperçu de la page citée
 * passe avant Wikipédia, qui n'héberge pas les affiches.
 */
export function firstImage(
  query: string,
  kind: ImageKind,
  search: Search = findImages,
  page: string | null = null,
  readPage: typeof pageImage = pageImage,
  author: string | null = null,
): Promise<ImageResult | null> {
  const key = `${kind}:${query.trim().toLowerCase()}:${author ?? ""}:${page ?? ""}`;
  const known = cache.get(key);
  if (known && Date.now() - known.at < CACHE_TTL_MS) return known.result;
  const result = lookup(query, kind, page, search, readPage, author);
  cache.delete(key);
  cache.set(key, { at: Date.now(), result });
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return result;
}

const KINDS: ImageKind[] = ["book", "game", "repo", "any", "page"];

/** GET /api/image-search?q=…&kind=book|game|repo|any|page&author=…&page=https://… → { image, page, title } ou { image: null }. */
export async function handleImageSearch(request: Request, pathname: string): Promise<{ status: number; body: string } | null> {
  if (pathname !== "/api/image-search" || request.method !== "GET") return null;
  const params = new URL(request.url).searchParams;
  const query = (params.get("q") ?? "").trim().slice(0, 200);
  const kind = KINDS.find((candidate) => candidate === params.get("kind")) ?? "any";
  const page = params.get("page");
  if (query.length < 2 && !page) return { status: 400, body: JSON.stringify({ error: "q manquant" }) };
  const author = (params.get("author") ?? "").trim().slice(0, 120) || null;
  const found = await firstImage(query, kind, findImages, page && /^https:\/\//iu.test(page) ? page : null, pageImage, author);
  return { status: 200, body: JSON.stringify(found ? { image: found.image, page: found.page, title: found.title } : { image: null }) };
}

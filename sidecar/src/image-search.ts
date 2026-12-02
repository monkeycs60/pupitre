/**
 * Recherche d'images vérifiées pour les composants Pupitre UI : couvertures
 * Goodreads, Apple Livres et Open Library, affiches IMDb, jaquettes et captures
 * Steam, vignettes Wikipédia. Chaque URL rendue a répondu en image : l'agent
 * n'a plus à en deviner une.
 */

import { authorMatches, bookScore, sameTitle, titleMatches, titleParts } from "./image-match";

export { titleMatches } from "./image-match";

export type ImageKind = "book" | "film" | "game" | "repo" | "any" | "page";

export interface ImageResult {
  source: "goodreads" | "apple" | "openlibrary" | "imdb" | "steam" | "github" | "wikipedia" | "page";
  title: string;
  subtitle: string | null;
  image: string;
  page: string;
  screenshots?: string[];
}

export interface ImageSearchOptions {
  kind?: ImageKind;
  /** Auteur d'un livre : affine les catalogues, jamais envoyé à Wikipédia qui trouverait sa page. */
  author?: string | null;
  year?: number | null;
  lang?: "fr" | "en";
  limit?: number;
  screenshots?: boolean;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const HEADERS = { "user-agent": "Pupitre/1.0 (recherche d'images)", accept: "application/json" };
const BROWSER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const DEFAULT_TIMEOUT = 5_000;
const MAX_SCREENSHOTS = 6;

type Fetch = typeof fetch;

async function getJson(fetcher: Fetch, url: string, timeoutMs: number, agent = HEADERS["user-agent"]): Promise<any> {
  const response = await fetcher(url, { headers: { ...HEADERS, "user-agent": agent }, signal: AbortSignal.timeout(timeoutMs) });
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

interface Ranked {
  result: ImageResult;
  score: number;
}

const GOOD_MATCH = 0.85;
const MIN_MATCH = 0.45;

function rank(results: ImageResult[], title: string, author: string | null): Ranked[] {
  return results
    .map((result) => ({ result, score: bookScore({ title: result.title, author: result.subtitle }, title, author) }))
    .filter((entry) => entry.score >= MIN_MATCH)
    .sort((left, right) => right.score - left.score);
}

async function goodreads(fetcher: Fetch, query: string, timeoutMs: number): Promise<ImageResult[]> {
  const data = await getJson(fetcher, `https://www.goodreads.com/book/auto_complete?format=json&q=${encodeURIComponent(query)}`, timeoutMs, BROWSER_AGENT);
  return (Array.isArray(data) ? data : [])
    .filter((book: any) => typeof book?.imageUrl === "string" && book.imageUrl.startsWith("https://") && !/nophoto/iu.test(book.imageUrl))
    .map((book: any): ImageResult => ({
      source: "goodreads",
      title: String(book.title),
      subtitle: typeof book.author?.name === "string" ? book.author.name : null,
      image: book.imageUrl.replace(/\._S[XY]\d+_(?=\.\w+$)/u, "._SY600_"),
      page: `https://www.goodreads.com${book.bookUrl ?? ""}`,
    }));
}

async function appleBooks(fetcher: Fetch, query: string, timeoutMs: number): Promise<ImageResult[]> {
  const data = await getJson(fetcher, `https://itunes.apple.com/search?media=ebook&country=fr&limit=5&term=${encodeURIComponent(query)}`, timeoutMs, BROWSER_AGENT);
  return (Array.isArray(data?.results) ? data.results : [])
    .filter((book: any) => typeof book?.artworkUrl100 === "string" && book.artworkUrl100.startsWith("https://"))
    .map((book: any): ImageResult => ({
      source: "apple",
      title: String(book.trackName),
      subtitle: typeof book.artistName === "string" ? book.artistName : null,
      image: book.artworkUrl100.replace(/\/\d+x\d+bb\.(\w+)$/u, "/600x600bb.$1"),
      page: String(book.trackViewUrl ?? "https://books.apple.com"),
    }));
}

const VIDEO = new Set(["movie", "tvSeries", "tvMiniSeries", "tvMovie", "tvSpecial", "short", "video"]);

async function imdb(fetcher: Fetch, query: string, year: number | null, kind: ImageKind, timeoutMs: number): Promise<ImageResult[]> {
  const data = await getJson(fetcher, `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(query.toLowerCase())}.json`, timeoutMs, BROWSER_AGENT);
  const entries = (Array.isArray(data?.d) ? data.d : []).filter((entry: any) =>
    /^tt\d+$/u.test(String(entry?.id)) && typeof entry.i?.imageUrl === "string" && entry.i.imageUrl.startsWith("https://")
    && (kind === "game" ? entry.qid === "videoGame" : VIDEO.has(entry.qid)));
  const dated = year === null ? entries : entries.filter((entry: any) => typeof entry.y === "number" && Math.abs(entry.y - year) <= 1);
  const named = entries.filter((entry: any) => sameTitle(String(entry.l), query));
  const kept = kind === "game" ? entries.filter((entry: any) => titleMatches(String(entry.l), query))
    : kind === "any" ? dated.filter((entry: any) => sameTitle(String(entry.l), query))
      : dated.length > 0 ? dated : named;
  return kept.map((entry: any): ImageResult => ({
    source: "imdb",
    title: String(entry.l),
    subtitle: [entry.y, entry.s].filter(Boolean).join(" · ") || null,
    image: entry.i.imageUrl.replace(/\._V1_.*(\.\w+)$/u, "._V1_UX500_$1"),
    page: `https://www.imdb.com/title/${entry.id}/`,
  }));
}

async function openLibrary(fetcher: Fetch, query: string, author: string | null, limit: number, timeoutMs: number): Promise<ImageResult[]> {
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
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent([query, author].filter(Boolean).join(" "))}&limit=${limit * 2}&fields=title,author_name,first_publish_year,cover_i,key`;
  const data = await getJson(fetcher, url, timeoutMs);
  return (Array.isArray(data?.docs) ? data.docs : [])
    .filter((doc: any) => typeof doc.cover_i === "number" && doc.cover_i > 0)
    .filter((doc: any) => author === null || authorMatches((doc.author_name ?? []).join(" "), author))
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
    .filter((item: any) => typeof item.id === "number" && titleMatches(String(item.name), query))
    .sort((left: any, right: any) => Number(sameTitle(String(right.name), query)) - Number(sameTitle(String(left.name), query)))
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

interface Step {
  source: ImageResult["source"];
  find: () => Promise<ImageResult[]>;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function catalogCovers(query: string, author: string | null, limit: number, fetcher: Fetch, timeoutMs: number, errors: string[]): Promise<ImageResult[]> {
  const full = [query, author].filter(Boolean).join(" ");
  const last = titleParts(query).at(-1) ?? query;
  const steps: Step[] = [
    ...[...new Set([full, [last, author].filter(Boolean).join(" "), last])]
      .map((asked): Step => ({ source: "goodreads", find: () => goodreads(fetcher, asked, timeoutMs) })),
    { source: "apple", find: () => appleBooks(fetcher, full, timeoutMs) },
  ];
  const ranked: Ranked[] = [];
  for (const step of steps) {
    if (ranked.filter((entry) => entry.score >= GOOD_MATCH).length >= limit) break;
    try {
      ranked.push(...rank(await step.find(), query, author));
    } catch (error) {
      errors.push(`${step.source} : ${message(error)}`);
    }
  }
  return ranked.sort((left, right) => right.score - left.score).map((entry) => entry.result);
}

function isIsbn(query: string): boolean {
  return ISBN.test(query.replace(/[\s-]/gu, ""));
}

function plan(query: string, kind: ImageKind, options: Required<Pick<ImageSearchOptions, "lang" | "limit" | "timeoutMs" | "screenshots">> & { author: string | null; year: number | null }, fetcher: Fetch, errors: string[]): Step[] {
  const { author, year, lang, limit, timeoutMs, screenshots } = options;
  const encyclopedia: Step = { source: "wikipedia", find: () => wikipedia(fetcher, query, lang, limit, timeoutMs, kind) };
  const films: Step = { source: "imdb", find: () => imdb(fetcher, query, year, kind, timeoutMs) };
  if (kind === "book") {
    return [
      ...(isIsbn(query) ? [] : [{ source: "goodreads" as const, find: () => catalogCovers(query, author, limit, fetcher, timeoutMs, errors) }]),
      { source: "openlibrary", find: () => openLibrary(fetcher, query, author, limit, timeoutMs) },
      encyclopedia,
    ];
  }
  if (kind === "film") return [films, encyclopedia];
  if (kind === "game") return [{ source: "steam", find: () => steam(fetcher, query, lang, timeoutMs, screenshots) }, films, encyclopedia];
  if (kind === "repo") return [{ source: "github", find: () => github(fetcher, query, timeoutMs) }, encyclopedia];
  if (kind === "any") return year === null ? [encyclopedia] : [films, encyclopedia];
  return [];
}

export async function findImages(query: string, options: ImageSearchOptions = {}): Promise<{ results: ImageResult[]; errors: string[] }> {
  const fetcher = options.fetch ?? fetch;
  const kind = options.kind ?? "any";
  const limit = Math.min(5, Math.max(1, options.limit ?? 3));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT;
  const errors: string[] = [];
  const results: ImageResult[] = [];
  const steps = plan(query, kind, {
    lang: options.lang ?? "fr",
    limit,
    timeoutMs,
    screenshots: options.screenshots === true,
    author: options.author ?? null,
    year: options.year ?? null,
  }, fetcher, errors);
  for (const step of steps) {
    if (results.length >= limit) break;
    try {
      const found = await step.find();
      const checked = await Promise.all(found.slice(0, limit * 2).map(async (result) => (await isImage(fetcher, result.image, timeoutMs) ? result : null)));
      for (const result of checked) {
        if (result && results.length < limit && !results.some((known) => known.image === result.image)) results.push(result);
      }
    } catch (error) {
      errors.push(`${step.source} : ${message(error)}`);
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
const GENERIC_IMAGE = /(?:^|[/_.-])(?:logo|placeholder|no-?photo|no-?cover|favicon)(?:[/_.-]|$)/iu;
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
      headers: { "user-agent": BROWSER_AGENT, accept: "text/html" },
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
    if (!image.startsWith("https://") || GENERIC_IMAGE.test(new URL(image).pathname)) return null;
    if (!await isImage(fetcher, image, timeoutMs)) return null;
    const title = html.match(/<title[^>]*>([^<]{1,200})<\/title>/iu)?.[1]?.trim() ?? url.hostname;
    return { source: "page", title, subtitle: null, image, page: url.href };
  } catch {
    return null;
  }
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MISS_TTL_MS = 5 * 60 * 1000;
const CACHE_LIMIT = 500;
const cache = new Map<string, { until: number; result: Promise<ImageResult | null> }>();

type Search = (query: string, options: ImageSearchOptions) => Promise<{ results: ImageResult[]; errors: string[] }>;

export interface ImageRequest {
  query: string;
  kind: ImageKind;
  /** Pages citées par l'agent, la fiche de l'élément d'abord. */
  pages?: string[];
  author?: string | null;
  year?: number | null;
}

export interface ImageSources {
  search?: Search;
  readPage?: (page: string) => Promise<ImageResult | null>;
}

async function lookup({ query, kind, pages = [], author = null, year = null }: ImageRequest, search: Search, readPage: (page: string) => Promise<ImageResult | null>): Promise<ImageResult | null> {
  const read = async (urls: string[]) => (await Promise.all(urls.map((url) => readPage(url).catch(() => null)))).find((result) => result !== null) ?? null;
  const fromSearch = () => search(query, { kind, limit: 1, author, year }).then((found) => found.results[0] ?? null).catch(() => null);
  if (kind === "book" || kind === "game" || kind === "repo") return (await fromSearch()) ?? read(pages);
  return (await read(pages.slice(0, 1))) ?? (kind === "page" ? null : await fromSearch()) ?? read(pages.slice(1));
}

/**
 * Première image vérifiée pour un titre, mise en cache : l'écran la demande à
 * chaque affichage. Pour un film ou un produit, l'aperçu de la page citée passe
 * avant la recherche.
 */
export function firstImage(request: ImageRequest, { search = findImages, readPage = pageImage }: ImageSources = {}): Promise<ImageResult | null> {
  const key = JSON.stringify([request.kind, request.query.trim().toLowerCase(), request.author ?? "", request.year ?? "", request.pages ?? []]);
  const known = cache.get(key);
  if (known && Date.now() < known.until) return known.result;
  const entry = { until: Date.now() + CACHE_TTL_MS, result: lookup(request, search, readPage) };
  void entry.result.then((result) => {
    if (result === null) entry.until = Date.now() + MISS_TTL_MS;
  });
  cache.delete(key);
  cache.set(key, entry);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return entry.result;
}

const KINDS: ImageKind[] = ["book", "film", "game", "repo", "any", "page"];
const MAX_PAGES = 5;
const ANSWER_WITHIN_MS = 8_000;

/** GET /api/image-search?q=…&kind=…&author=…&year=…&page=https://… (répétable) → { image, page, title }, { image: null } ou { image: null, pending: true }. */
export async function handleImageSearch(request: Request, pathname: string): Promise<{ status: number; body: string } | null> {
  if (pathname !== "/api/image-search" || request.method !== "GET") return null;
  const params = new URL(request.url).searchParams;
  const query = (params.get("q") ?? "").trim().slice(0, 200);
  const pages = params.getAll("page").filter((page) => /^https:\/\//iu.test(page)).slice(0, MAX_PAGES);
  if (query.length < 2 && pages.length === 0) return { status: 400, body: JSON.stringify({ error: "q manquant" }) };
  const year = Number(params.get("year"));
  const found = await Promise.race([
    firstImage({
      query,
      kind: KINDS.find((candidate) => candidate === params.get("kind")) ?? "any",
      pages,
      author: (params.get("author") ?? "").trim().slice(0, 120) || null,
      year: Number.isInteger(year) && year > 1000 ? year : null,
    }),
    Bun.sleep(ANSWER_WITHIN_MS).then(() => "pending" as const),
  ]);
  if (found === "pending") return { status: 200, body: JSON.stringify({ image: null, pending: true }) };
  return { status: 200, body: JSON.stringify(found ? { image: found.image, page: found.page, title: found.title } : { image: null }) };
}

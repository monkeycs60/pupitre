/**
 * Recherche d'images vérifiées pour les composants Pupitre UI : couvertures
 * Goodreads, Apple Livres et Open Library, affiches IMDb, jaquettes et captures
 * Steam, boîtes Esprit Jeu et Jeux de NIM, objets iFixit et UPCitemdb, lieux
 * OpenStreetMap, photos libres Openverse, vignettes Wikipédia. Chaque URL rendue a répondu en image : l'agent
 * n'a plus à en deviner une.
 */

import { APP_AGENT, BROWSER_AGENT, getJson, isImage, PausedError } from "./image-http";
import type { Fetch } from "./image-http";
import { authorMatches, bookScore, coverage, sameTitle, surplus, titleMatches, titleParts } from "./image-match";
import { amazonProduct, barcodeCatalog, boardGameBoxes, boardGameEntity, brave, commons, ifixit, ikea, legoSet, openStreetMap, openverse, productName } from "./image-open-sources";

export { titleMatches } from "./image-match";

export type ImageKind = "book" | "film" | "game" | "boardgame" | "place" | "product" | "repo" | "any" | "page";

export interface ImageResult {
  source: "goodreads" | "apple" | "openlibrary" | "imdb" | "steam" | "github" | "wikipedia" | "wikidata" | "commons" | "openverse" | "brave" | "upcitemdb" | "ifixit" | "brickset" | "ikea" | "amazon" | "espritjeu" | "jeuxdenim" | "page";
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
  /** Ville ou région d'un lieu. */
  near?: string | null;
  lang?: "fr" | "en";
  limit?: number;
  screenshots?: boolean;
  /** Clé Brave Search : sans elle, cette source est sautée. */
  braveKey?: string | null;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const HEADERS = { "user-agent": APP_AGENT, accept: "application/json" };
const DEFAULT_TIMEOUT = 5_000;
const MAX_SCREENSHOTS = 6;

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

interface WikipediaOptions {
  lang: string;
  limit: number;
  timeoutMs: number;
  kind: ImageKind;
  near: string | null;
}

function encyclopediaMatches(pageTitle: string, query: string, kind: ImageKind, near: string | null): boolean {
  if (kind === "place") return coverage(query, pageTitle) >= 0.6 && surplus(pageTitle, query, near) <= 0.4;
  if (kind === "product" || kind === "boardgame") return coverage(query, pageTitle) >= 0.99 && surplus(pageTitle, query, null) <= 0.4;
  return titleMatches(pageTitle, query);
}

async function wikipedia(fetcher: Fetch, query: string, { lang, limit, timeoutMs, kind, near }: WikipediaOptions): Promise<ImageResult[]> {
  const asked = [query, near, kind === "boardgame" ? "jeu de société" : null].filter(Boolean).join(" ");
  const url = `https://${lang}.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(asked)}&limit=${limit * 2}`;
  const data = await getJson(fetcher, url, timeoutMs);
  return (Array.isArray(data?.pages) ? data.pages : [])
    .filter((page: any) => typeof page?.thumbnail?.url === "string" && encyclopediaMatches(String(page.title), query, kind, near))
    .filter((page: any) => kind !== "boardgame" || /jeu|game/iu.test(`${page.title} ${page.description ?? ""}`))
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

interface PlanOptions {
  kind: ImageKind;
  author: string | null;
  year: number | null;
  near: string | null;
  lang: "fr" | "en";
  limit: number;
  timeoutMs: number;
  screenshots: boolean;
  braveKey: string | null;
}

function plan(query: string, options: PlanOptions, fetcher: Fetch, errors: string[]): Step[] {
  const { kind, author, year, near, lang, limit, timeoutMs, screenshots, braveKey } = options;
  const encyclopedia: Step = { source: "wikipedia", find: () => wikipedia(fetcher, query, { lang, limit, timeoutMs, kind, near }) };
  const films: Step = { source: "imdb", find: () => imdb(fetcher, query, year, kind, timeoutMs) };
  const web = (title: string, context: string | null): Step[] => (braveKey === null ? [] : [{ source: "brave", find: () => brave(fetcher, braveKey, title, context, kind, timeoutMs) }]);
  const freePhotos = (title: string, context: string | null): Step => ({ source: "openverse", find: () => openverse(fetcher, title, context, timeoutMs) });
  if (kind === "book") {
    return [
      ...(isIsbn(query) ? [] : [{ source: "goodreads" as const, find: () => catalogCovers(query, author, limit, fetcher, timeoutMs, errors) }]),
      { source: "openlibrary", find: () => openLibrary(fetcher, query, author, limit, timeoutMs) },
      encyclopedia,
      ...(isIsbn(query) ? [] : web(query, author)),
    ];
  }
  if (kind === "film") return [films, encyclopedia, ...web(query, year === null ? null : String(year))];
  if (kind === "game") return [{ source: "steam", find: () => steam(fetcher, query, lang, timeoutMs, screenshots) }, films, encyclopedia, ...web(query, null)];
  if (kind === "boardgame") {
    return [
      { source: "espritjeu", find: () => boardGameBoxes(fetcher, query, timeoutMs) },
      { source: "wikidata", find: () => boardGameEntity(fetcher, query, timeoutMs) },
      encyclopedia,
      ...web(query, null),
      freePhotos(query, "board game"),
    ];
  }
  if (kind === "place") {
    return [
      encyclopedia,
      { source: "wikidata", find: () => openStreetMap(fetcher, query, near, timeoutMs, (page) => pageImage(page, fetcher, timeoutMs, true)) },
      ...web(query, near),
      freePhotos(query, near),
      { source: "commons", find: () => commons(fetcher, query, near, timeoutMs) },
    ];
  }
  if (kind === "product") {
    const name = productName(query);
    return [
      ...(/(?<!\p{L})ikea(?!\p{L})/iu.test(query) ? [{ source: "ikea" as const, find: () => ikea(fetcher, name, timeoutMs) }] : []),
      { source: "brickset", find: async () => legoSet(query) },
      { source: "ifixit", find: () => ifixit(fetcher, name, timeoutMs) },
      ...web(name, null),
      { source: "upcitemdb", find: () => barcodeCatalog(fetcher, name, timeoutMs) },
      encyclopedia,
      freePhotos(name, null),
    ];
  }
  if (kind === "repo") return [{ source: "github", find: () => github(fetcher, query, timeoutMs) }, encyclopedia];
  if (kind === "any") return [...(year === null ? [] : [films]), encyclopedia, ...web(query, null), freePhotos(query, null)];
  return [];
}

export interface ImageSearch {
  results: ImageResult[];
  errors: string[];
  /** Délai avant de relancer, quand une source a demandé d'attendre. */
  retryInMs?: number;
}

export async function findImages(query: string, options: ImageSearchOptions = {}): Promise<ImageSearch> {
  const fetcher = options.fetch ?? fetch;
  const kind = options.kind ?? "any";
  const limit = Math.min(5, Math.max(1, options.limit ?? 3));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT;
  const errors: string[] = [];
  const results: ImageResult[] = [];
  let retryInMs: number | undefined;
  const steps = plan(query, {
    kind,
    lang: options.lang ?? "fr",
    limit,
    timeoutMs,
    screenshots: options.screenshots === true,
    author: options.author ?? null,
    year: options.year ?? null,
    near: options.near ?? null,
    braveKey: options.braveKey?.trim() || null,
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
      if (error instanceof PausedError) retryInMs = Math.min(retryInMs ?? Infinity, error.retryInMs);
    }
  }
  return { results, errors, ...(retryInMs === undefined ? {} : { retryInMs }) };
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
const GENERIC_IMAGE = /(?:^|[/_.-])(?:logo|icon|apple-touch|placeholder|no-?photo|no-?cover|favicon)(?:[/_.-]|$)/iu;
const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|.*\.local$|.*\.internal$)/iu;

function attribute(tag: string, name: string): string | null {
  return tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, "iu"))?.[1]?.replace(/&amp;/gu, "&") ?? null;
}

function structuredImages(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(structuredImages);
  if (typeof value !== "object" || value === null) return [];
  const record = value as Record<string, unknown>;
  const own = [record.image].flat().map((image) => (typeof image === "object" && image !== null ? (image as Record<string, unknown>).url : image));
  const logoHolder = record["@type"] === "Organization" || record["@type"] === "WebSite";
  return [
    ...(logoHolder ? [] : own.filter((image): image is string => typeof image === "string" && image.length > 0)),
    ...structuredImages(record["@graph"]),
    ...structuredImages(record.mainEntity),
  ];
}

/** Images déclarées par une page : aperçu social, puis données structurées. */
function pageImages(html: string): string[] {
  const metas = html.match(/<meta\b[^>]*>/giu) ?? [];
  const links = html.match(/<link\b[^>]*>/giu) ?? [];
  const social = ["og:image:secure_url", "og:image", "twitter:image", "twitter:image:src"].flatMap((name) =>
    metas.filter((meta) => (attribute(meta, "property") ?? attribute(meta, "name"))?.toLowerCase() === name).map((meta) => attribute(meta, "content")));
  const linked = links.filter((link) => attribute(link, "rel")?.toLowerCase() === "image_src").map((link) => attribute(link, "href"));
  const structured = [...html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/giu)].flatMap(([, source]) => {
    try {
      return structuredImages(JSON.parse(source));
    } catch {
      return [];
    }
  });
  return [...social, ...linked, ...structured].filter((value): value is string => value !== null);
}

/** Photos du corps d'une page, pour le site d'un lieu sans aperçu social. */
function contentPhotos(html: string): string[] {
  return (html.match(/<img\b[^>]*>/giu) ?? [])
    .filter((tag) => Number(attribute(tag, "width") ?? 600) >= 400)
    .map((tag) => attribute(tag, "src"))
    .filter((source): source is string => source !== null && /\.(?:jpe?g|webp|avif)(?:\?|$)/iu.test(source))
    .slice(0, 3);
}

async function firstValid(images: string[], fetcher: Fetch, timeoutMs: number): Promise<string | null> {
  const valid = await Promise.all(images.map((image) => isImage(fetcher, image, timeoutMs)));
  return images.find((_, index) => valid[index]) ?? null;
}

/** Image d'aperçu (og:image) d'une page publique citée par l'agent : affiche, jaquette, visuel du produit. */
export async function pageImage(page: string, fetcher: Fetch = fetch, timeoutMs = DEFAULT_TIMEOUT, withContent = false): Promise<ImageResult | null> {
  let url: URL;
  try {
    url = new URL(page);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || PRIVATE_HOST.test(url.hostname)) return null;
  const amazon = amazonProduct(url);
  if (amazon && await isImage(fetcher, amazon.image, timeoutMs)) return amazon;
  try {
    const response = await fetcher(url.href, {
      headers: { "user-agent": BROWSER_AGENT, accept: "text/html" },
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok || !(response.headers.get("content-type") ?? "").includes("html")) return null;
    const html = (await response.text()).slice(0, PAGE_BYTES);
    const candidates = [...pageImages(html), ...(withContent ? contentPhotos(html) : [])]
      .map((value) => new URL(value, response.url || url).href.replace(/^http:/iu, "https:"))
      .filter((image) => image.startsWith("https://") && !GENERIC_IMAGE.test(new URL(image).pathname));
    const image = await firstValid([...new Set(candidates)].slice(0, 4), fetcher, timeoutMs);
    if (!image) return null;
    const title = html.match(/<title[^>]*>([^<]{1,200})<\/title>/iu)?.[1]?.trim() ?? url.hostname;
    return { source: "page", title, subtitle: null, image, page: url.href };
  } catch {
    return null;
  }
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MISS_TTL_MS = 5 * 60 * 1000;
const CACHE_LIMIT = 500;
const MAX_RETRY_MS = 2 * 60 * 1000;
const cache = new Map<string, { until: number; result: Promise<ImageResult | null> }>();

type Search = (query: string, options: ImageSearchOptions) => Promise<ImageSearch>;

export interface ImageRequest {
  query: string;
  kind: ImageKind;
  /** Pages citées par l'agent, la fiche de l'élément d'abord. */
  pages?: string[];
  author?: string | null;
  year?: number | null;
  near?: string | null;
}

export interface ImageSources {
  search?: Search;
  readPage?: (page: string) => Promise<ImageResult | null>;
}

type Retry = (inMs: number) => void;

async function lookup({ query, kind, pages = [], author = null, year = null, near = null }: ImageRequest, search: Search, readPage: (page: string) => Promise<ImageResult | null>, retry: Retry): Promise<ImageResult | null> {
  const read = async (urls: string[]) => (await Promise.all(urls.map((url) => readPage(url).catch(() => null)))).find((result) => result !== null) ?? null;
  const fromSearch = () => search(query, { kind, limit: 1, author, year, near }).then((found) => {
    if (found.results.length === 0 && found.retryInMs !== undefined) retry(found.retryInMs);
    return found.results[0] ?? null;
  }).catch(() => null);
  if (kind === "book" || kind === "game" || kind === "boardgame" || kind === "repo") return (await fromSearch()) ?? read(pages);
  return (await read(pages.slice(0, 1))) ?? (kind === "page" ? null : await fromSearch()) ?? read(pages.slice(1));
}

function keyOf(request: ImageRequest): string {
  return JSON.stringify([request.kind, request.query.trim().toLowerCase(), request.author ?? "", request.year ?? "", request.near ?? "", request.pages ?? []]);
}

function missExpiry(request: ImageRequest): number {
  return cache.get(keyOf(request))?.until ?? 0;
}

/**
 * Première image vérifiée pour un titre, mise en cache : l'écran la demande à
 * chaque affichage. Pour un film ou un produit, l'aperçu de la page citée passe
 * avant la recherche.
 */
export function firstImage(request: ImageRequest, { search = findImages, readPage = (page) => pageImage(page, fetch, DEFAULT_TIMEOUT, request.kind === "place") }: ImageSources = {}): Promise<ImageResult | null> {
  const key = keyOf(request);
  const known = cache.get(key);
  if (known && Date.now() < known.until) return known.result;
  let missTtl = MISS_TTL_MS;
  const result = lookup(request, search, readPage, (inMs) => { missTtl = Math.min(MISS_TTL_MS, inMs); });
  const entry = { until: Date.now() + CACHE_TTL_MS, result };
  void result.then((found) => {
    if (found === null) entry.until = Date.now() + missTtl;
  });
  cache.delete(key);
  cache.set(key, entry);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return entry.result;
}

const KINDS: ImageKind[] = ["book", "film", "game", "boardgame", "place", "product", "repo", "any", "page"];
const MAX_PAGES = 5;
const ANSWER_WITHIN_MS = 8_000;
const PENDING_RETRY_MS = 3_000;

/** GET /api/image-search?q=…&kind=…&author=…&year=…&near=…&page=https://… (répétable) → { image, page, title } ou { image: null, retryInMs? }. */
export async function handleImageSearch(request: Request, pathname: string, braveKey: string | null = null): Promise<{ status: number; body: string } | null> {
  if (pathname !== "/api/image-search" || request.method !== "GET") return null;
  const params = new URL(request.url).searchParams;
  const query = (params.get("q") ?? "").trim().slice(0, 200);
  const pages = params.getAll("page").filter((page) => /^https:\/\//iu.test(page)).slice(0, MAX_PAGES);
  if (query.length < 2 && pages.length === 0) return { status: 400, body: JSON.stringify({ error: "q manquant" }) };
  const year = Number(params.get("year"));
  const asked: ImageRequest = {
    query,
    kind: KINDS.find((candidate) => candidate === params.get("kind")) ?? "any",
    pages,
    author: (params.get("author") ?? "").trim().slice(0, 120) || null,
    near: (params.get("near") ?? "").trim().slice(0, 120) || null,
    year: Number.isInteger(year) && year > 1000 ? year : null,
  };
  const found = await Promise.race([firstImage(asked, { search: (text, options) => findImages(text, { ...options, braveKey }) }), Bun.sleep(ANSWER_WITHIN_MS).then(() => "pending" as const)]);
  if (found === "pending") return { status: 200, body: JSON.stringify({ image: null, retryInMs: PENDING_RETRY_MS }) };
  if (found) return { status: 200, body: JSON.stringify({ image: found.image, page: found.page, title: found.title }) };
  const wait = missExpiry(asked) - Date.now();
  return { status: 200, body: JSON.stringify({ image: null, ...(wait > 0 && wait <= MAX_RETRY_MS ? { retryInMs: wait } : {}) }) };
}

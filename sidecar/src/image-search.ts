/**
 * Recherche d'images vérifiées pour les composants Pupitre UI : couvertures
 * Open Library, jaquettes et captures Steam, vignettes Wikipédia. Chaque URL
 * rendue a répondu en image : l'agent n'a plus à en deviner une.
 */

export type ImageKind = "book" | "game" | "any";

export interface ImageResult {
  source: "openlibrary" | "steam" | "wikipedia";
  title: string;
  subtitle: string | null;
  image: string;
  page: string;
  screenshots?: string[];
}

export interface ImageSearchOptions {
  kind?: ImageKind;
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

/** Les vignettes de recherche font 60 px ; Wikimedia ne sert que des largeurs fixes, dont 330 px. */
function widerThumbnail(url: string): string {
  const absolute = url.startsWith("//") ? `https:${url}` : url;
  return absolute.replace(/\/(\d+)px-/u, "/330px-").replace(/\?.*$/u, "");
}

async function wikipedia(fetcher: Fetch, query: string, lang: string, limit: number, timeoutMs: number): Promise<ImageResult[]> {
  const url = `https://${lang}.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(query)}&limit=${limit * 2}`;
  const data = await getJson(fetcher, url, timeoutMs);
  return (Array.isArray(data?.pages) ? data.pages : [])
    .filter((page: any) => typeof page?.thumbnail?.url === "string")
    .map((page: any): ImageResult => ({
      source: "wikipedia",
      title: String(page.title),
      subtitle: typeof page.description === "string" ? page.description : null,
      image: widerThumbnail(page.thumbnail.url),
      page: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(page.key))}`,
    }));
}

const PLAN: Record<ImageKind, Array<"openlibrary" | "steam" | "wikipedia">> = {
  book: ["openlibrary", "wikipedia"],
  game: ["steam", "wikipedia"],
  any: ["wikipedia"],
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
        ? await openLibrary(fetcher, query, limit, timeoutMs)
        : source === "steam"
          ? await steam(fetcher, query, lang, timeoutMs, options.screenshots === true)
          : await wikipedia(fetcher, query, lang, limit, timeoutMs);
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

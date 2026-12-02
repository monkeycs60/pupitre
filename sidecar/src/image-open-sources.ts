import { APP_AGENT, BROWSER_AGENT, getJson, request } from "./image-http";
import type { Fetch } from "./image-http";
import { authorMatches, coverage, sameTitle, surplus, titleParts, words } from "./image-match";
import type { ImageKind, ImageResult } from "./image-search";

const GENERIC_PHOTO = /(?<!\p{L})(blason|armoiries|coat of arms|logo|carte|map|plan|drapeau|flag|timbre|stamp)(?!\p{L})/iu;

function sized(photo: any): string {
  const commons = String(photo.url).match(/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/(\w\/\w\w)\/([^/?]+)$/u);
  if (commons) return `https://upload.wikimedia.org/wikipedia/commons/thumb/${commons[1]}/${commons[2]}/330px-${commons[2]}`;
  return /staticflickr\.com/u.test(photo.url) || typeof photo.thumbnail !== "string" ? photo.url : photo.thumbnail;
}

/** Photos libres (Flickr, Commons) dont le titre porte tous les mots demandés. */
export async function openverse(fetcher: Fetch, title: string, context: string | null, timeoutMs: number): Promise<ImageResult[]> {
  const query = [title, context].filter(Boolean).join(" ");
  const data = await getJson(fetcher, `https://api.openverse.org/v1/images/?page_size=8&q=${encodeURIComponent(query)}`, timeoutMs);
  return (Array.isArray(data?.results) ? data.results : [])
    .filter((photo: any) => typeof photo?.url === "string" && photo.url.startsWith("https://"))
    .filter((photo: any) => !GENERIC_PHOTO.test(String(photo.title)) && coverage(title, String(photo.title)) >= 0.99)
    .sort((left: any, right: any) => surplus(String(left.title), title, context) - surplus(String(right.title), title, context))
    .map((photo: any): ImageResult => ({
      source: "openverse",
      title: String(photo.title),
      subtitle: typeof photo.creator === "string" ? photo.creator : null,
      image: sized(photo),
      page: String(photo.foreign_landing_url ?? photo.url),
    }));
}

function commonsThumbnail(file: string): string {
  return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file.replace(/ /gu, "_"))}?width=330`;
}

/** Photos de Wikimedia Commons dont le nom de fichier porte tous les mots demandés. */
export async function commons(fetcher: Fetch, title: string, context: string | null, timeoutMs: number): Promise<ImageResult[]> {
  const query = [title, context, "filemime:jpeg"].filter(Boolean).join(" ");
  const data = await getJson(fetcher, `https://commons.wikimedia.org/w/api.php?action=query&format=json&list=search&srnamespace=6&srlimit=8&srsearch=${encodeURIComponent(query)}`, timeoutMs);
  return (Array.isArray(data?.query?.search) ? data.query.search : [])
    .map((found: any) => String(found?.title ?? "").replace(/^[^:]+:/u, ""))
    .filter((file: string) => file && !GENERIC_PHOTO.test(file) && coverage(title, file) >= 0.99)
    .map((file: string): ImageResult => ({
      source: "commons",
      title: file.replace(/\.\w+$/u, ""),
      subtitle: null,
      image: commonsThumbnail(file),
      page: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file)}`,
    }));
}

async function wikidataImage(fetcher: Fetch, id: string, title: string, timeoutMs: number): Promise<ImageResult | null> {
  const data = await getJson(fetcher, `https://www.wikidata.org/w/api.php?action=wbgetclaims&format=json&property=P18&entity=${encodeURIComponent(id)}`, timeoutMs);
  const file = data?.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
  if (typeof file !== "string" || /logo/iu.test(file)) return null;
  return { source: "wikidata", title, subtitle: null, image: commonsThumbnail(file), page: `https://www.wikidata.org/wiki/${id}` };
}

type ReadPage = (page: string) => Promise<ImageResult | null>;

/** Lieu trouvé sur OpenStreetMap, illustré par Wikidata ou par son site officiel. */
export async function openStreetMap(fetcher: Fetch, title: string, context: string | null, timeoutMs: number, readPage: ReadPage): Promise<ImageResult[]> {
  const query = [title, context].filter(Boolean).join(" ");
  const data = await getJson(fetcher, `https://nominatim.openstreetmap.org/search?format=jsonv2&extratags=1&limit=3&q=${encodeURIComponent(query)}`, timeoutMs);
  const places = (Array.isArray(data) ? data : [])
    .filter((place: any) => coverage(title, String(place?.name ?? "")) >= 0.6 && surplus(String(place.name), title, context) <= 0.4);
  const tags = places.map((place: any) => ({ name: String(place.name), ...(place.extratags ?? {}) }));
  const entity = tags.find((tag: any) => /^Q\d+$/u.test(String(tag.wikidata)));
  const pictured = entity ? await wikidataImage(fetcher, entity.wikidata, entity.name, timeoutMs).catch(() => null) : null;
  if (pictured) return [pictured];
  const site = tags.map((tag: any) => tag.website ?? tag["contact:website"]).find((value: unknown) => typeof value === "string" && !/facebook\.com|instagram\.com/iu.test(value));
  if (typeof site !== "string") return [];
  const found = await readPage(site.replace(/^http:/iu, "https:"));
  return found ? [found] : [];
}

const ACCESSORY = /(?<!\p{L})(for|pour|compatible|replacement|rechange|remplacement|spare|parts?|liners?|gasket|case|cover|sleeve|strap|protector|accessor(?:y|ies)|accessoires?|housse|coque|étui|sticker|manual)(?!\p{L})/iu;
const SIZE = /(?<![\p{L}\d])\d+(?:[.,]\d+)?\s*(?:cm|mm|ml|cl|l|litres?|kg|g|w|tasses?|cups?|pouces|personnes?)(?!\p{L})/giu;

/** Nom d'un produit sans ses contenances ni ses dimensions, qui varient d'une fiche à l'autre. */
export function productName(title: string): string {
  return title.replace(SIZE, " ").replace(/\s+/gu, " ").trim() || title;
}

/** Le produit lui-même, jamais une pièce ou un étui qui le cite. */
function isProduct(candidate: string, name: string): boolean {
  if (ACCESSORY.test(candidate) && !ACCESSORY.test(name)) return false;
  const asked = new Set(words(name));
  return words(candidate).slice(0, 3).some((word) => asked.has(word));
}

/** Catalogue public de codes-barres : photos de vendeurs, cent recherches par jour. */
export async function barcodeCatalog(fetcher: Fetch, title: string, timeoutMs: number): Promise<ImageResult[]> {
  const data = await getJson(fetcher, `https://api.upcitemdb.com/prod/trial/search?type=product&s=${encodeURIComponent(title)}`, timeoutMs);
  return (Array.isArray(data?.items) ? data.items : [])
    .filter((item: any) => Array.isArray(item?.images) && isProduct(String(item.title), title) && coverage(title, `${item.brand ?? ""} ${item.title}`) >= 0.66)
    .sort((left: any, right: any) => coverage(title, `${right.brand ?? ""} ${right.title}`) - coverage(title, `${left.brand ?? ""} ${left.title}`))
    .flatMap((item: any) => item.images
      .filter((image: unknown): image is string => typeof image === "string" && /^https?:\/\//u.test(image))
      .slice(0, 2)
      .map((image: string): ImageResult => ({
        source: "upcitemdb",
        title: String(item.title),
        subtitle: typeof item.brand === "string" ? item.brand : null,
        image: image.replace(/^http:/u, "https:"),
        page: `https://www.upcitemdb.com/upc/${item.upc ?? item.ean ?? ""}`,
      })));
}

const STOCK = /(?:^|\.)(?:alamy|shutterstock|istockphoto|gettyimages|dreamstime|depositphotos|123rf|adobe|youtube|tiktok|facebook|instagram|pinterest)\./iu;
const BRAVE_WORDS: Partial<Record<ImageKind, string>> = { book: "livre couverture", film: "film affiche", game: "jeu vidéo jaquette", boardgame: "jeu de société boîte" };
const PORTRAIT_KINDS = new Set<ImageKind>(["book", "film"]);

/** Recherche d'images Brave, avec la clé de l'utilisateur : une requête par seconde, deux mille par mois en gratuit. */
export async function brave(fetcher: Fetch, key: string, title: string, context: string | null, kind: ImageKind, timeoutMs: number): Promise<ImageResult[]> {
  const asked = [title, context, BRAVE_WORDS[kind]].filter(Boolean).join(" ");
  const url = `https://api.search.brave.com/res/v1/images/search?q=${encodeURIComponent(asked)}&count=12&safesearch=strict`;
  const data: any = await (await request(fetcher, url, timeoutMs, APP_AGENT, "application/json", { "x-subscription-token": key })).json();
  return (Array.isArray(data?.results) ? data.results : []).flatMap((result: any): ImageResult[] => {
    const name = String(result?.title ?? "");
    const page = String(result?.url ?? "");
    const image = result?.thumbnail?.src;
    const { width = 0, height = 0 } = result?.properties ?? {};
    if (typeof image !== "string" || !image.startsWith("https://") || !URL.canParse(page)) return [];
    if (STOCK.test(new URL(page).hostname) || result.confidence === "low" || Math.min(width, height) < 180) return [];
    if (PORTRAIT_KINDS.has(kind) && height < width * 1.15) return [];
    if (kind === "product" && ACCESSORY.test(name) && !ACCESSORY.test(title)) return [];
    if (kind === "book" && context !== null && !authorMatches(`${name} ${page}`, context)) return [];
    if (coverage(title, `${name} ${new URL(page).pathname}`) < (kind === "product" ? 0.6 : 0.75)) return [];
    return [{ source: "brave", title: name || title, subtitle: typeof result.source === "string" ? result.source : null, image, page }];
  });
}

/** Appareils électroniques photographiés par iFixit. */
export async function ifixit(fetcher: Fetch, title: string, timeoutMs: number): Promise<ImageResult[]> {
  const data = await getJson(fetcher, `https://www.ifixit.com/api/2.0/suggest/${encodeURIComponent(title)}?doctypes=device`, timeoutMs);
  return (Array.isArray(data?.results) ? data.results : [])
    .map((device: any) => ({ name: String(device?.display_title ?? device?.title ?? ""), image: device?.image?.large ?? device?.image?.medium ?? device?.image?.standard, page: device?.url }))
    .filter((device: any) => typeof device.image === "string" && coverage(title, device.name) >= 0.99 && surplus(device.name, title, null) <= 0.4)
    .sort((left: any, right: any) => surplus(left.name, title, null) - surplus(right.name, title, null))
    .map((device: any): ImageResult => ({
      source: "ifixit",
      title: device.name,
      subtitle: null,
      image: device.image,
      page: typeof device.page === "string" ? device.page : "https://www.ifixit.com",
    }));
}

/** Boîte Lego de Brickset, retrouvée par le numéro du set. */
export function legoSet(title: string): ImageResult[] {
  const number = /(?<!\p{L})lego(?!\p{L})/iu.test(title) ? title.match(/(?<!\d)(\d{4,6})(?!\d)/u)?.[1] : null;
  if (!number) return [];
  return [{ source: "brickset", title, subtitle: null, image: `https://images.brickset.com/sets/images/${number}-1.jpg`, page: `https://brickset.com/sets/${number}-1` }];
}

/** Image d'un produit Amazon d'après le numéro porté par son adresse. */
export function amazonProduct(page: URL): ImageResult | null {
  const id = /(^|\.)amazon\.[a-z.]+$/iu.test(page.hostname) ? page.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:[/?]|$)/iu)?.[1] : null;
  if (!id) return null;
  return { source: "amazon", title: page.hostname, subtitle: null, image: `https://images-na.ssl-images-amazon.com/images/P/${id.toUpperCase()}.01.LZZZZZZZ.jpg`, page: page.href };
}

export async function ikea(fetcher: Fetch, title: string, timeoutMs: number): Promise<ImageResult[]> {
  const name = title.replace(/(?<!\p{L})ikea(?!\p{L})/giu, "").trim();
  const data = await getJson(fetcher, `https://sik.search.blue.cdtapps.com/fr/fr/search-result-page?types=PRODUCT&size=5&q=${encodeURIComponent(name)}`, timeoutMs, BROWSER_AGENT);
  const items = data?.searchResultPage?.products?.main?.items;
  return (Array.isArray(items) ? items : [])
    .map((item: any) => item?.product)
    .filter((product: any) => typeof product?.mainImageUrl === "string" && coverage(String(product.name), name) >= 0.99)
    .map((product: any): ImageResult => ({
      source: "ikea",
      title: String(product.name),
      subtitle: typeof product.typeName === "string" ? product.typeName : null,
      image: product.mainImageUrl,
      page: String(product.pipUrl ?? "https://www.ikea.com/fr/fr/"),
    }));
}

function decodeEntities(value: string): string {
  return value.replace(/\\'/gu, "'").replace(/&amp;/gu, "&").replace(/&#0?39;|&rsquo;/gu, "'").replace(/&quot;/gu, "\"").replace(/&eacute;/gu, "é").replace(/&egrave;/gu, "è");
}

interface Box {
  result: ImageResult;
  score: number;
}

const EXACT_BOX = 0.95;

function boxes(games: Array<{ image: string; name: string }>, title: string, source: ImageResult["source"], page: string): Box[] {
  return games
    .filter(({ name }) => !/(?<!\p{L})ext(?:ension)?(?!\p{L})/iu.test(name) || /ext/iu.test(title))
    .map((game) => ({ ...game, score: sameTitle(titleParts(title)[0], game.name) ? 1 : coverage(titleParts(title)[0], game.name) - 0.5 * surplus(game.name, title, "FR") }))
    .filter(({ score }) => score >= 0.6)
    .map(({ image, name, score }): Box => ({ result: { source, title: name, subtitle: null, image, page }, score }));
}

/** Boîte d'un jeu de société dans le catalogue Esprit Jeu, sans ses extensions. */
async function espritJeu(fetcher: Fetch, title: string, timeoutMs: number): Promise<Box[]> {
  const name = titleParts(title)[0];
  const url = `https://www.espritjeu.com/dhtml/resultat_recherche.php?keywords=${encodeURIComponent(name)}`;
  const response = await request(fetcher, url, timeoutMs, BROWSER_AGENT, "text/html");
  const html = new TextDecoder("windows-1252").decode(await response.arrayBuffer());
  return boxes([...html.matchAll(/src="(https:\/\/www\.espritjeu\.com\/upload\/image\/[^"?]+-moyenne\.jpg)[^"]*"\s[^>]*?alt="([^"]*)"/gu)]
    .map(([, image, alt]) => ({ image, name: decodeEntities(alt) })), title, "espritjeu", url);
}

/** Couverture d'un jeu de société dans le catalogue belge Jeux de NIM. */
async function jeuxDeNim(fetcher: Fetch, title: string, timeoutMs: number): Promise<Box[]> {
  const name = titleParts(title)[0];
  const url = `https://www.jeuxdenim.be/search?q=${encodeURIComponent(name)}`;
  const html = await (await request(fetcher, url, timeoutMs, BROWSER_AGENT, "text/html")).text();
  return boxes([...html.matchAll(/<img src="images\/jeux\/([\w.-]+)_small\.jpg">[\s\S]{0,400}?<h2><a[^>]*>([^<]+)<\/a>/gu)]
    .map(([, file, label]) => ({ image: `https://www.jeuxdenim.be/images/jeux/${file}_large01.jpg`, name: decodeEntities(label) })), title, "jeuxdenim", url);
}

/** Boîte au titre le plus proche : la seconde boutique départage une édition voisine. */
export async function boardGameBoxes(fetcher: Fetch, title: string, timeoutMs: number): Promise<ImageResult[]> {
  const found: Box[] = [];
  let failure: unknown = null;
  for (const shop of [espritJeu, jeuxDeNim]) {
    if (found.some(({ score }) => score >= EXACT_BOX)) break;
    try {
      found.push(...await shop(fetcher, title, timeoutMs));
    } catch (error) {
      failure = error;
    }
  }
  if (found.length === 0 && failure) throw failure;
  return found.sort((left, right) => right.score - left.score).map(({ result }) => result);
}

/** Jeu de société de Wikidata, quand une photo de la boîte ou du plateau y est liée. */
export async function boardGameEntity(fetcher: Fetch, title: string, timeoutMs: number): Promise<ImageResult[]> {
  const data = await getJson(fetcher, `https://www.wikidata.org/w/api.php?action=query&format=json&list=search&srlimit=1&srsearch=${encodeURIComponent(`${title} haswbstatement:P31=Q131436`)}`, timeoutMs);
  const id = data?.query?.search?.[0]?.title;
  if (typeof id !== "string") return [];
  const found = await wikidataImage(fetcher, id, title, timeoutMs);
  return found ? [found] : [];
}

import { expect, test } from "bun:test";
import { HostPacer, PausedError } from "../src/image-http";
import { amazonProduct, productName } from "../src/image-open-sources";
import { findImages, pageImage } from "../src/image-search";

type Route = (url: URL) => unknown;

function fakeFetch(routes: Route[], dead: string[] = []): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (init?.method === "HEAD") {
      const alive = !dead.some((part) => url.href.includes(part));
      return new Response(null, { status: alive ? 200 : 404, headers: { "content-type": "image/jpeg" } });
    }
    for (const route of routes) {
      const found = route(url);
      if (found instanceof Response) return found;
      if (found !== undefined) return new Response(JSON.stringify(found), { headers: { "content-type": "application/json" } });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
}

const html = (body: string) => new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
const first = async (query: string, kind: "boardgame" | "place" | "product", fetcher: typeof fetch, near: string | null = null) =>
  (await findImages(query, { kind, near, limit: 1, fetch: fetcher })).results[0];

test("un jeu de société prend la boîte du jeu, pas celle d'une extension ni d'une autre version", async () => {
  const card = (file: string, alt: string) => `<img src="https://www.espritjeu.com/upload/image/${file}-moyenne.jpg?1" border="0" alt="${alt}" title="${alt}">`;
  const fetcher = fakeFetch([
    (url) => url.hostname === "www.espritjeu.com"
      ? html(card("turbulences", "Turbulences (Ext. Sky Team)") + card("sky-team", "Sky Team"))
      : undefined,
  ]);
  expect(await first("Sky Team", "boardgame", fetcher)).toMatchObject({ source: "espritjeu", image: "https://www.espritjeu.com/upload/image/sky-team-moyenne.jpg" });
});

test("une édition voisine cède la place au titre exact du second catalogue, sous-titre ignoré", async () => {
  const asked: string[] = [];
  const fetcher = fakeFetch([
    (url) => url.hostname === "www.espritjeu.com" ? html('<img src="https://www.espritjeu.com/upload/image/sakura-moyenne.jpg" border="0" alt="Dorfromantik Sakura">') : undefined,
    (url) => {
      if (url.hostname !== "www.jeuxdenim.be") return undefined;
      asked.push(url.searchParams.get("q") ?? "");
      return html('<a href="jeu-D"><img src="images/jeux/DorfRomantik_small.jpg"></a></div><div><h2><a href="jeu-D">Dorf Romantik</a></h2>');
    },
  ]);
  expect((await first("Dorfromantik : le jeu de plateau", "boardgame", fetcher))?.image).toBe("https://www.jeuxdenim.be/images/jeux/DorfRomantik_large01.jpg");
  expect(asked).toEqual(["Dorfromantik"]);
});

test("un lieu homonyme d'une autre ville est écarté, son site officiel l'illustre", async () => {
  const fetcher = fakeFetch([
    (url) => url.hostname === "fr.wikipedia.org" ? { pages: [{ key: "x", title: "Jardin botanique de Kyoto", thumbnail: { url: "https://thumb.wikimedia.org/a/60px-K.jpg" } }] } : undefined,
    (url) => url.hostname === "nominatim.openstreetmap.org"
      ? [{ name: "Bureau de poste" }, { name: "Café Piha", extratags: { website: "http://www.cafepiha.dev/" } }]
      : undefined,
    (url) => url.hostname === "www.cafepiha.dev"
      ? html('<meta property="og:image" content=""><img src="/logo.svg"><img width="80" src="/vignette.jpg"><img src="/salle.jpg">')
      : undefined,
  ]);
  expect((await first("Café Piha", "place", fetcher, "Bordeaux"))?.image).toBe("https://www.cafepiha.dev/salle.jpg");
});

test("un lieu d'OpenStreetMap relié à Wikidata prend sa photo", async () => {
  const fetcher = fakeFetch([
    (url) => url.hostname === "fr.wikipedia.org" ? { pages: [] } : undefined,
    (url) => url.hostname === "nominatim.openstreetmap.org" ? [{ name: "Alhambra", extratags: { wikidata: "Q47476" } }] : undefined,
    (url) => url.hostname === "www.wikidata.org" ? { claims: { P18: [{ mainsnak: { datavalue: { value: "Vue de l'Alhambra.jpg" } } }] } } : undefined,
  ]);
  expect((await first("Alhambra", "place", fetcher, "Grenade"))?.image).toBe("https://commons.wikimedia.org/wiki/Special:FilePath/Vue_de_l'Alhambra.jpg?width=330");
});

test("un objet ne prend ni un accessoire ni un autre modèle", async () => {
  const item = (title: string, file: string) => ({ title, brand: "", images: [`http://img.dev/${file}.jpg`] });
  const fetcher = fakeFetch([
    (url) => url.hostname === "api.upcitemdb.com"
      ? { items: [item("Case for Sony WH-1000XM6", "etui"), item("Sony WH-1000XM5 Headphones", "xm5"), item("Sony WH-1000XM6 Headphones", "xm6")] }
      : undefined,
  ]);
  expect((await first("Sony WH-1000XM6", "product", fetcher))?.image).toBe("https://img.dev/xm6.jpg");
});

test("une contenance ne bloque pas la recherche, un numéro de modèle si", () => {
  expect(productName("Le Creuset Cocotte ronde 24 cm")).toBe("Le Creuset Cocotte ronde");
  expect(productName("Moka Bialetti 3 tasses")).toBe("Moka Bialetti");
  expect(productName("Nike Pegasus 41")).toBe("Nike Pegasus 41");
});

test("une photo libre doit porter tous les mots du titre, sans être un blason", async () => {
  const photo = (title: string, file: string) => ({ title, url: `https://live.staticflickr.com/${file}.jpg` });
  const fetcher = fakeFetch([
    (url) => url.hostname === "api.openverse.org"
      ? { results: [photo("Blason Saint-Émilion", "blason"), photo("Rue de Libourne", "autre"), { title: "Saint-Émilion, Gironde", url: "https://upload.wikimedia.org/wikipedia/commons/a/ab/Saint.jpg" }] }
      : undefined,
  ]);
  expect((await first("Saint-Émilion", "place", fetcher, "Gironde"))?.image).toBe("https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Saint.jpg/330px-Saint.jpg");
});

test("une page Amazon citée donne la photo du produit d'après son numéro", async () => {
  expect(amazonProduct(new URL("https://www.amazon.fr/Kindle/dp/B0CFPJYX7P/ref=x"))?.image).toBe("https://images-na.ssl-images-amazon.com/images/P/B0CFPJYX7P.01.LZZZZZZZ.jpg");
  expect(amazonProduct(new URL("https://notamazon.example/dp/B0CFPJYX7P"))).toBeNull();
  const blocked = fakeFetch([(url) => url.hostname === "www.amazon.fr" ? new Response("captcha", { status: 503 }) : undefined]);
  expect((await pageImage("https://www.amazon.fr/dp/B0CFPJYX7P", blocked))?.source).toBe("amazon");
});

test("une page sans aperçu social donne l'image de ses données structurées, pas une icône", async () => {
  const fetcher = fakeFetch([() => html(
    '<meta property="og:image" content="/android-icon-192.png"><script type="application/ld+json">{"@graph":[{"@type":"Organization","image":"https://x.dev/societe.jpg"},{"@type":"Product","image":[{"url":"https://x.dev/produit.jpg"}]}]}</script>',
  )]);
  expect((await pageImage("https://x.dev/p", fetcher))?.image).toBe("https://x.dev/produit.jpg");
});

test("un service qui demande d'attendre est laissé tranquille jusqu'au bout du délai", async () => {
  let now = 0;
  let sent = 0;
  const pacer = new HostPacer([[/wikipedia/u, "wikimedia", 10]], async () => {}, () => now);
  const answer = (status: number, headers: Record<string, string> = {}) => async () => { sent += 1; return new Response(null, { status, headers }); };
  const refused = await pacer.run("fr.wikipedia.org", answer(429, { "retry-after": "27" })).catch((error) => error);
  expect(refused).toBeInstanceOf(PausedError);
  expect(refused.retryInMs).toBe(27_000);
  await pacer.run("en.wikipedia.org", answer(200)).catch(() => {});
  expect(sent).toBe(1);
  now = 27_001;
  expect((await pacer.run("en.wikipedia.org", answer(200))).status).toBe(200);
  expect(sent).toBe(2);
});

test("deux requêtes au même service partent l'une après l'autre", async () => {
  const order: string[] = [];
  const pacer = new HostPacer([[/lent/u, "lent", 5]], Bun.sleep);
  const send = (name: string) => async () => { order.push(`${name} part`); await Bun.sleep(5); order.push(`${name} arrive`); return new Response(null); };
  await Promise.all([pacer.run("lent.dev", send("a")), pacer.run("lent.dev", send("b"))]);
  expect(order).toEqual(["a part", "a arrive", "b part", "b arrive"]);
});

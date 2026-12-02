import { expect, test } from "bun:test";
import { bookScore } from "../src/image-match";
import { describeImages, findImages, firstImage, handleImageSearch, pageImage } from "../src/image-search";
import type { ImageResult } from "../src/image-search";

type Route = (url: URL, init?: RequestInit) => Response | undefined;

function fakeFetch(routes: Route[], dead: string[] = []): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (init?.method === "HEAD") {
      return dead.some((part) => url.href.includes(part))
        ? new Response(null, { status: 404 })
        : new Response(null, { status: 200, headers: { "content-type": "image/jpeg" } });
    }
    for (const route of routes) {
      const response = route(url, init);
      if (response) return response;
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
}

const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });

const cover = (image: string): ImageResult => ({ source: "page", title: "x", subtitle: null, image, page: "https://x.dev" });

test("un livre prend l'édition française de Goodreads, en grand, sans résumé ni autre tome", async () => {
  const fetcher = fakeFetch([
    (url) => url.hostname === "www.goodreads.com"
      ? json([
        { title: "Résumé de Terres de sang", author: { name: "Timothy Snyder" }, imageUrl: "https://i.gr-assets.com/books/1/1._SY75_.jpg", bookUrl: "/book/show/1" },
        { title: "Terres de sang", author: { name: "Un Homonyme" }, imageUrl: "https://i.gr-assets.com/books/1/2._SY75_.jpg", bookUrl: "/book/show/2" },
        { title: "Terres de sang: L'Europe entre Hitler et Staline", author: { name: "Timothy Snyder" }, imageUrl: "https://i.gr-assets.com/books/1/3._SY75_.jpg", bookUrl: "/book/show/3" },
      ])
      : undefined,
  ]);
  const { results } = await findImages("Terres de sang", { kind: "book", author: "Timothy Snyder", limit: 1, fetch: fetcher });
  expect(results).toEqual([{
    source: "goodreads",
    title: "Terres de sang: L'Europe entre Hitler et Staline",
    subtitle: "Timothy Snyder",
    image: "https://i.gr-assets.com/books/1/3._SY600_.jpg",
    page: "https://www.goodreads.com/book/show/3",
  }]);
});

test("Apple Livres prend le relais quand Goodreads n'a qu'une couverture vide ou un autre tome", async () => {
  const fetcher = fakeFetch([
    (url) => url.hostname === "www.goodreads.com"
      ? json([
        { title: "One Piece, Tome 18 : Ace entre en scène", author: { name: "Eiichiro Oda" }, imageUrl: "https://i.gr-assets.com/books/1/18._SY75_.jpg" },
        { title: "One Piece, tome 1", author: { name: "Eiichiro Oda" }, imageUrl: "https://s.gr-assets.com/assets/nophoto/book/50x75.png" },
      ])
      : undefined,
    (url) => url.hostname === "itunes.apple.com"
      ? json({ results: [{ trackName: "One Piece Tome 1", artistName: "Eiichiro Oda", artworkUrl100: "https://is1-ssl.mzstatic.com/a/9782331009532.jpg/100x100bb.jpg", trackViewUrl: "https://books.apple.com/1" }] })
      : undefined,
  ]);
  const { results } = await findImages("One Piece, tome 1", { kind: "book", author: "Eiichiro Oda", limit: 1, fetch: fetcher });
  expect(results.map((result) => result.image)).toEqual(["https://is1-ssl.mzstatic.com/a/9782331009532.jpg/600x600bb.jpg"]);
});

test("le bon titre du bon auteur l'emporte, un homonyme ou un dérivé ne compte pas", () => {
  const score = (title: string, author: string | null, asked: string, by: string | null) => bookScore({ title, author }, asked, by);
  expect(score("Dune (Dune, #1)", "Frank Herbert", "Dune", "Frank Herbert")).toBeGreaterThan(score("The Road to Dune", "Frank Herbert", "Dune", "Frank Herbert"));
  expect(score("L'Empire ultime (Fils-des-brumes, #1)", "Brandon Sanderson", "Fils-des-Brumes, tome 1 : L'Empire ultime", "Brandon Sanderson")).toBeGreaterThan(0.85);
  expect(score("L'Arabe du futur 1", "Riad Sattouf", "L'Arabe du futur", "Riad Sattouf")).toBeGreaterThan(score("L'Arabe du futur 5 : Une jeunesse", "Riad Sattouf", "L'Arabe du futur", "Riad Sattouf"));
  expect(score("La Seconde Guerre mondiale", "Claude Quétel", "La Seconde Guerre mondiale", "Antony Beevor")).toBe(0);
  expect(score("Summary of Atomic Habits by James Clear", "James Clear", "Atomic Habits", "James Clear")).toBe(0);
  expect(score("Stalingrad", "Antony Beevor", "La Seconde Guerre mondiale", "Antony Beevor")).toBe(0);
});

test("une affiche de film vient d'IMDb, l'année départageant les homonymes", async () => {
  const entry = (id: string, l: string, y: number, qid = "movie") => ({ id, l, y, qid, i: { imageUrl: `https://m.media-amazon.com/images/M/${id}._V1_.jpg` } });
  const fetcher = fakeFetch([
    (url) => url.hostname === "v3.sg.media-imdb.com"
      ? json({ d: [entry("in1", "Holiday Guide", 2024), entry("tt1", "Shogun", 1980, "tvMiniSeries"), entry("tt2", "Shōgun", 2024, "tvSeries"), entry("tt3", "Shogun", 2024, "videoGame")] })
      : undefined,
  ]);
  const { results } = await findImages("Shogun", { kind: "film", year: 2024, limit: 3, fetch: fetcher });
  expect(results.map((result) => result.image)).toEqual(["https://m.media-amazon.com/images/M/tt2._V1_UX500_.jpg"]);
  const game = await findImages("Shogun", { kind: "game", limit: 1, fetch: fetcher });
  expect(game.results.map((result) => result.page)).toEqual(["https://www.imdb.com/title/tt3/"]);
});

test("un jeu au nom différent n'illustre pas la recherche Steam", async () => {
  const fetcher = fakeFetch([
    (url) => url.pathname === "/api/storesearch/" ? json({ items: [{ id: 1, name: "Cozy Farm" }] }) : undefined,
  ]);
  expect((await findImages("Astro Bot", { kind: "game", fetch: fetcher })).results).toEqual([]);
});

test("une fiche bloquée laisse les autres pages citées illustrer le livre", async () => {
  const read: string[] = [];
  const found = await firstImage(
    { query: "Livre introuvable C", kind: "book", pages: ["https://babelio.dev/c", "https://goodreads.dev/c"] },
    {
      search: async () => ({ results: [], errors: [] }),
      readPage: async (page) => { read.push(page); return page.includes("goodreads") ? cover("https://img.dev/c.jpg") : null; },
    },
  );
  expect(found?.image).toBe("https://img.dev/c.jpg");
  expect(read).toEqual(["https://babelio.dev/c", "https://goodreads.dev/c"]);
});

test("l'échec d'une recherche est retenté après cinq minutes, une image est gardée la journée", async () => {
  let calls = 0;
  const sources = { search: async () => { calls += 1; return { results: calls > 1 ? [cover("https://img.dev/d.jpg")] : [], errors: [] }; }, readPage: async () => null };
  const request = { query: "Livre lent D", kind: "book" as const };
  const now = Date.now;
  try {
    expect(await firstImage(request, sources)).toBeNull();
    expect(await firstImage(request, sources)).toBeNull();
    expect(calls).toBe(1);
    Date.now = () => now() + 6 * 60 * 1000;
    expect((await firstImage(request, sources))?.image).toBe("https://img.dev/d.jpg");
    Date.now = () => now() + 60 * 60 * 1000;
    await firstImage(request, sources);
    expect(calls).toBe(2);
  } finally {
    Date.now = now;
  }
});

test("un livre prend la couverture Open Library et écarte une couverture morte", async () => {
  const fetcher = fakeFetch([
    (url) => url.hostname === "openlibrary.org" && url.pathname === "/search.json"
      ? json({ docs: [
        { title: "Project Hail Mary", author_name: ["Andy Weir"], first_publish_year: 2021, cover_i: 111, key: "/works/OL1W" },
        { title: "Sans couverture", key: "/works/OL2W" },
        { title: "Couverture morte", cover_i: 222, key: "/works/OL3W" },
      ] })
      : undefined,
  ], ["/b/id/222-"]);

  const { results } = await findImages("Projet Dernière Chance", { kind: "book", fetch: fetcher });
  expect(results).toEqual([{
    source: "openlibrary",
    title: "Project Hail Mary",
    subtitle: "Andy Weir · 2021",
    image: "https://covers.openlibrary.org/b/id/111-M.jpg",
    page: "https://openlibrary.org/works/OL1W",
  }]);
});

test("un ISBN donne directement la couverture, sans recherche", async () => {
  const { results } = await findImages("978-2-07-036002-4", { kind: "book", fetch: fakeFetch([]) });
  expect(results[0]?.image).toBe("https://covers.openlibrary.org/b/isbn/9782070360024-M.jpg?default=false");
});

test("un jeu prend la jaquette Steam et, sur demande, ses captures", async () => {
  const fetcher = fakeFetch([
    (url) => url.pathname === "/api/storesearch/" ? json({ items: [{ id: 1874880, name: "Arma Reforger" }] }) : undefined,
    (url) => url.pathname === "/api/appdetails" ? json({ 1874880: { data: { screenshots: [{ path_thumbnail: "https://cdn.dev/ss1.jpg" }, { path_thumbnail: "http://cdn.dev/ss2.jpg" }] } } }) : undefined,
  ]);
  const { results } = await findImages("Arma Reforger", { kind: "game", screenshots: true, fetch: fetcher });
  expect(results[0]).toMatchObject({
    image: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1874880/header.jpg",
    page: "https://store.steampowered.com/app/1874880",
    screenshots: ["https://cdn.dev/ss1.jpg"],
  });
});

test("une vignette Wikipédia est agrandie à une largeur que Wikimedia sert", async () => {
  const fetcher = fakeFetch([
    (url) => url.hostname === "fr.wikipedia.org"
      ? json({ pages: [{ key: "Tour_Eiffel", title: "Tour Eiffel", description: "tour de Paris", thumbnail: { url: "//thumb.wikimedia.org/a/a8/T.jpg/60px-T.jpg?utm_source=x" } }, { key: "Sans", title: "Sans image" }] })
      : undefined,
  ]);
  const { results } = await findImages("Tour Eiffel", { fetch: fetcher });
  expect(results.map((result) => result.image)).toEqual(["https://thumb.wikimedia.org/a/a8/T.jpg/330px-T.jpg"]);
});

test("une source en panne passe à la suivante et l'erreur est rapportée", async () => {
  const fetcher = fakeFetch([
    (url) => url.hostname === "openlibrary.org" ? new Response("oops", { status: 503 }) : undefined,
    (url) => url.hostname === "fr.wikipedia.org" ? json({ pages: [{ key: "Dune", title: "Dune", thumbnail: { url: "https://thumb.wikimedia.org/d/60px-D.jpg" } }] }) : undefined,
  ]);
  const found = await findImages("Dune Herbert", { kind: "book", fetch: fetcher });
  expect(found.results.map((result) => result.source)).toEqual(["wikipedia"]);
  expect(found.errors).toContain("openlibrary : 503 sur openlibrary.org");
});

test("sans résultat, la consigne dit d'omettre l'image", () => {
  expect(describeImages("Rien", { results: [], errors: [] })).toContain("Omets l'image");
});

test("la route rend la première image et ne cherche qu'une fois par titre", async () => {
  let calls = 0;
  const search = async () => {
    calls += 1;
    return { results: [{ source: "openlibrary" as const, title: "Dune", subtitle: null, image: "https://covers.dev/d.jpg", page: "https://openlibrary.org/d" }], errors: [] };
  };
  expect(await firstImage({ query: "Dune Herbert unique", kind: "book" }, { search })).toMatchObject({ image: "https://covers.dev/d.jpg" });
  expect(await firstImage({ query: "dune herbert unique ", kind: "book" }, { search })).toMatchObject({ image: "https://covers.dev/d.jpg" });
  expect(calls).toBe(1);

  expect(await handleImageSearch(new Request("http://x/api/other"), "/api/other")).toBeNull();
  const missing = await handleImageSearch(new Request("http://x/api/image-search?q=a"), "/api/image-search");
  expect(missing?.status).toBe(400);
});

test("une page Wikipédia au titre différent n'illustre pas la recherche", async () => {
  const { titleMatches } = await import("../src/image-search");
  expect(titleMatches("Node.js", "Next.js")).toBe(false);
  expect(titleMatches("Dune (film, 2021)", "Dune Denis Villeneuve film")).toBe(true);
  expect(titleMatches("Gustave Eiffel", "Tour Eiffel")).toBe(false);
});

test("un dépôt GitHub donne son aperçu social", async () => {
  const fetcher = fakeFetch([
    (url) => url.hostname === "api.github.com" && url.pathname === "/repos/vercel/next.js"
      ? json({ full_name: "vercel/next.js", stargazers_count: 130000, description: "The React Framework", html_url: "https://github.com/vercel/next.js" })
      : undefined,
  ]);
  const { results } = await findImages("vercel/next.js", { kind: "repo", fetch: fetcher });
  expect(results[0]).toMatchObject({ image: "https://opengraph.githubassets.com/1/vercel/next.js", subtitle: "130000 étoiles · The React Framework" });
});

test("l'aperçu d'une page citée donne son image, jamais sur un hôte local", async () => {
  const page = (image: string) => fakeFetch([() => new Response(
    `<html><head><title>Dune : Deuxième Partie</title><meta content="${image}" property="og:image" /></head></html>`,
    { headers: { "content-type": "text/html; charset=utf-8" } },
  )], ["/morte.jpg"]);
  const fetcher = page("/pictures/dune.jpg");
  expect(await pageImage("https://www.allocine.fr/film/1", fetcher)).toMatchObject({
    source: "page",
    title: "Dune : Deuxième Partie",
    image: "https://www.allocine.fr/pictures/dune.jpg",
  });
  expect(await pageImage("https://127.0.0.1:4820/api", fetcher)).toBeNull();
  expect(await pageImage("http://www.allocine.fr/film/1", fetcher)).toBeNull();
  expect(await pageImage("https://www.allocine.fr/film/1", page("/pictures/morte.jpg"))).toBeNull();
  expect(await pageImage("https://www.allocine.fr/film/1", page("/assets/logo.png"))).toBeNull();
});

test("pour un film, l'aperçu de la page passe avant la recherche ; pour un livre, après", async () => {
  const order: string[] = [];
  const search = async () => { order.push("search"); return { results: [], errors: [] }; };
  const readPage = async () => { order.push("page"); return { source: "page" as const, title: "x", subtitle: null, image: "https://img.dev/p.jpg", page: "https://x.dev" }; };
  expect((await firstImage({ query: "Film unique A", kind: "film", pages: ["https://x.dev/a"] }, { search, readPage }))?.image).toBe("https://img.dev/p.jpg");
  expect(order).toEqual(["page"]);
  order.length = 0;
  await firstImage({ query: "Livre unique B", kind: "book", pages: ["https://x.dev/b"] }, { search, readPage });
  expect(order).toEqual(["search", "page"]);
});

test("un livre ne prend jamais la photo de son auteur sur Wikipédia", async () => {
  const asked: string[] = [];
  const fetcher = fakeFetch([
    (url) => { if (url.hostname === "openlibrary.org") { asked.push(url.searchParams.get("q") ?? ""); return json({ docs: [] }); } return undefined; },
    (url) => url.hostname === "fr.wikipedia.org"
      ? (asked.push(`wiki:${url.searchParams.get("q")}`), json({ pages: [
        { key: "Brandon_Sanderson", title: "Brandon Sanderson", description: "écrivain américain", thumbnail: { url: "https://thumb.wikimedia.org/b/60px-B.jpg" } },
      ] }))
      : undefined,
  ]);
  const { results } = await findImages("Fils-des-Brumes Brandon Sanderson", { kind: "book", author: "Brandon Sanderson", fetch: fetcher });
  expect(results).toEqual([]);
  expect(asked).toEqual(["Fils-des-Brumes Brandon Sanderson Brandon Sanderson", "wiki:Fils-des-Brumes Brandon Sanderson"]);
});

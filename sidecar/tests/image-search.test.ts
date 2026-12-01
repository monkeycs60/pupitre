import { expect, test } from "bun:test";
import { describeImages, findImages } from "../src/image-search";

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
  expect(found.errors).toEqual(["openlibrary : 503 sur openlibrary.org"]);
});

test("sans résultat, la consigne dit d'omettre l'image", () => {
  expect(describeImages("Rien", { results: [], errors: [] })).toContain("Omets l'image");
});

test("la route rend la première image et ne cherche qu'une fois par titre", async () => {
  const { firstImage, handleImageSearch } = await import("../src/image-search");
  let calls = 0;
  const search = async () => {
    calls += 1;
    return { results: [{ source: "openlibrary" as const, title: "Dune", subtitle: null, image: "https://covers.dev/d.jpg", page: "https://openlibrary.org/d" }], errors: [] };
  };
  expect(await firstImage("Dune Herbert unique", "book", search)).toMatchObject({ image: "https://covers.dev/d.jpg" });
  expect(await firstImage("dune herbert unique ", "book", search)).toMatchObject({ image: "https://covers.dev/d.jpg" });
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
  const { pageImage } = await import("../src/image-search");
  const fetcher = (async () => new Response(
    '<html><head><title>Dune : Deuxième Partie</title><meta content="/pictures/dune.jpg" property="og:image" /></head></html>',
    { headers: { "content-type": "text/html; charset=utf-8" } },
  )) as unknown as typeof fetch;
  expect(await pageImage("https://www.allocine.fr/film/1", fetcher)).toMatchObject({
    source: "page",
    title: "Dune : Deuxième Partie",
    image: "https://www.allocine.fr/pictures/dune.jpg",
  });
  expect(await pageImage("https://127.0.0.1:4820/api", fetcher)).toBeNull();
  expect(await pageImage("http://www.allocine.fr/film/1", fetcher)).toBeNull();
});

test("pour un film, l'aperçu de la page passe avant Wikipédia ; pour un livre, après", async () => {
  const { firstImage } = await import("../src/image-search");
  const order: string[] = [];
  const search = async () => { order.push("search"); return { results: [], errors: [] }; };
  const readPage = async () => { order.push("page"); return { source: "page" as const, title: "x", subtitle: null, image: "https://img.dev/p.jpg", page: "https://x.dev" }; };
  expect((await firstImage("Film unique A", "any", search, "https://x.dev/a", readPage))?.image).toBe("https://img.dev/p.jpg");
  expect(order).toEqual(["page"]);
  order.length = 0;
  await firstImage("Livre unique B", "book", search, "https://x.dev/b", readPage);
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

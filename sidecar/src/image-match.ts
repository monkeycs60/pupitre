export interface TitleCandidate {
  title: string;
  author?: string | null;
}

const MINOR = new Set(["le", "la", "les", "l", "de", "du", "des", "d", "un", "une", "et", "the", "of", "a", "an", "and", "tome", "vol", "volume"]);
const DERIVED = /(?<!\p{L})(r[ée]sum[ée]s?|fiche|analyse|summary|study guide|dossier|questionnaire|coffret|collection set|books set|commentaire|sparknotes|cliffsnotes|workbook|book review)(?!\p{L})/iu;
const VOLUME = /(?:(?<!\p{L})(?:tomes?|vol(?:ume)?\.?|livre|book|n°|t)\s*|#)0*(\d{1,3})(?!\d)|\s(\d{1,2})(?=\s*(?::|$))/iu;

export function words(value: string): string[] {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 2);
}

function strongWords(value: string): string[] {
  const all = value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const strong = all.filter((word) => !MINOR.has(word));
  return strong.length > 0 ? strong : all;
}

function volume(value: string): number | null {
  const found = value.match(VOLUME);
  return found ? Number(found[1] ?? found[2]) : null;
}

export function titleParts(title: string): string[] {
  const parts = title
    .split(/\s*[:–—|]\s+|\s+-\s+|\s*,?\s*(?:tome|vol\.?|volume)\s*\d+\s*[:,-]?\s*/iu)
    .map((part) => part.trim())
    .filter((part) => strongWords(part).length > 0);
  return parts.length > 1 ? parts : [title];
}

export function authorMatches(candidate: string, asked: string): boolean {
  const known = new Set(words(candidate).filter((word) => word.length >= 3));
  return words(asked).some((word) => word.length >= 3 && !MINOR.has(word) && known.has(word));
}

function share(part: string[], whole: Set<string>): number {
  return part.length === 0 ? 0 : part.filter((word) => whole.has(word)).length / part.length;
}

/** Entre 0 (rien à voir ou dérivé) et 1 (même titre, même auteur). */
export function bookScore(candidate: TitleCandidate, title: string, author: string | null): number {
  if (DERIVED.test(candidate.title) && !DERIVED.test(title)) return 0;
  const askedVolume = volume(title);
  const candidateVolume = volume(candidate.title);
  if (askedVolume !== null && candidateVolume !== null && askedVolume !== candidateVolume) return 0;
  const sameAuthor = author !== null && authorMatches(candidate.author ?? "", author);
  if (author !== null && !sameAuthor && words(author).length >= 2) return 0;

  const available = new Set(strongWords(author === null ? `${candidate.title} ${candidate.author ?? ""}` : candidate.title));
  const whole = strongWords(title);
  const parts = titleParts(title);
  const coverage = Math.max(
    share(whole, available),
    ...parts.map((part, index) => share(strongWords(part), available) * (index === 0 || index === parts.length - 1 ? 0.95 : 0.6)),
  );
  if (coverage < 0.6) return 0;
  const asked = new Set([...whole, ...(author ? strongWords(author) : [])]);
  const main = strongWords(candidate.title.replace(/\(.*?\)/gu, "").split(/\s*[:|–—]\s+|\.\s+|\s+-\s+/u)[0] ?? candidate.title);
  const extra = main.filter((word) => !asked.has(word)).length / Math.max(1, main.length);
  const laterVolume = askedVolume === null && candidateVolume !== null && candidateVolume > 1 ? 0.25 : 0;
  const unknownAuthor = author !== null && !sameAuthor ? 0.3 : 0;
  return Math.max(0, coverage - 0.4 * extra - laterVolume - unknownAuthor);
}

/** Une page Wikipédia ne vaut que si son titre est bien celui cherché : « Node.js » n'illustre pas « Next.js ». */
export function titleMatches(pageTitle: string, query: string): boolean {
  const title = words(pageTitle.replace(/\(.*?\)/gu, ""));
  if (title.length === 0) return false;
  const asked = new Set(words(query));
  return title.filter((word) => asked.has(word)).length / title.length >= 0.6;
}

export function sameTitle(left: string, right: string): boolean {
  return strongWords(left).join("") === strongWords(right).join("");
}

/** Part des mots du titre présents dans le texte ; nulle si une référence chiffrée (XM6, V60) manque. */
export function coverage(title: string, candidate: string): number {
  const asked = strongWords(title);
  const known = new Set(strongWords(candidate));
  const compact = strongWords(candidate).join("");
  if (asked.some((word) => /\d/u.test(word) && !known.has(word) && !compact.includes(word))) return 0;
  return asked.filter((word) => known.has(word)).length / Math.max(1, asked.length);
}

/** Part des mots du candidat qui ne viennent ni du titre ni de son contexte. */
export function surplus(candidate: string, title: string, context: string | null): number {
  const asked = new Set([...strongWords(title), ...(context ? strongWords(context) : [])]);
  const found = strongWords(candidate.replace(/\(.*?\)/gu, ""));
  return found.filter((word) => !asked.has(word)).length / Math.max(1, found.length);
}

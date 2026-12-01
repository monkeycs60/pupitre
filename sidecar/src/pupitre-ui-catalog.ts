/**
 * Catalogue Pupitre UI donné aux agents. Le rendu et la lecture tolérante
 * vivent dans ui/src/pupitreUiSpec.ts : un champ ajouté ici doit y être lu.
 */
export const PUPITRE_UI_CATALOG = [
  "Composants Pupitre UI : un bloc ```pupitre-ui contenant un objet JSON strict (ou un tableau d'objets) devient un composant natif dans le fil.",
  "Les réponses de l'utilisateur reviennent dans son message suivant, sous « Ma réponse au composant : ».",
  '- choice, faire choisir une ou plusieurs options (2 à 12) : {"type":"choice","question":"Quelle base ?","multiple":false,"options":[{"label":"PostgreSQL","detail":"Transactions, déjà en prod","recommended":true,"score":8},{"label":"SQLite","detail":"Zéro serveur"}]}',
  '- swipe, faire trier des propositions une à une, à garder ou écarter : {"type":"swipe","title":"Pistes de refonte","cards":[{"title":"Cache Redis","body":"Divise par 3 le temps de réponse","meta":"Perf","tags":["2 j"]}]}',
  '- chart, une seule échelle : {"type":"chart","kind":"bar","title":"CA mensuel","unit":"k€","labels":["janv.","févr."],"series":[{"name":"2026","values":[12,15]}]}. kind : bar, hbar (classement aux libellés longs), line, area, donut (une série, 8 parts au plus).',
  '- stats, chiffres clés : {"type":"stats","items":[{"label":"Conversions","value":"1 240","delta":"+8 %","tone":"good","hint":"sur 30 jours"}]}. tone : good, bad ou neutral.',
  '- cards, présenter plusieurs éléments sans choix : {"type":"cards","items":[{"title":"…","body":"…","meta":"…","tags":["…"],"href":"https://…"}]}',
  "Chaque valeur d'un graphique ou d'un chiffre clé vient d'une source lue, jamais d'une estimation. Textes courts. Les décisions de fin de réponse restent dans le bloc TODO.",
].join("\n");

/**
 * Catalogue Pupitre UI donné aux agents. Le rendu et la lecture tolérante
 * vivent dans ui/src/pupitreUiSpec.ts : un champ ajouté ici doit y être lu.
 */
export const PUPITRE_UI_CATALOG = [
  "Composants Pupitre UI : un bloc ```pupitre-ui contenant un objet JSON strict (ou un tableau d'objets) devient un composant natif dans le fil, entre deux paragraphes de la réponse.",
  "Présente avec eux toute série d'éléments qui ont une identité (livres, jeux, lieux, produits, outils, options) : image, titre hiérarchisé, description de deux ou trois phrases, points forts et faibles, lien.",
  '- list, fiches ou classement : {"type":"list","title":"…","ranked":true,"items":[{"title":"Arma 3","subtitle":"2013","href":"https://…","image":"https://…","description":"Deux ou trois phrases : ce que c\'est, pour qui, pourquoi maintenant.","pros":["Modding sans limite"],"cons":["Manette mal gérée"],"bullets":["Antistasi : bâtir une rébellion"],"meta":["Simulation","Solo"],"badge":{"label":"Manette moyenne","tone":"warn"},"score":"4/5","value":"94,2","shop":true,"links":[{"label":"Explorer les mods","href":"https://…"}]}]}. Sans image ni description, la liste devient un tableau de classement compact (médailles sur les trois premiers). Pour une recommandation, donne toujours pros et cons.',
  '- cards, rangée de cartes illustrées : {"type":"cards","items":[{"title":"X4: Foundations","body":"Pour bâtir un empire.","image":"https://…","href":"https://…","badge":"Coup de cœur","tags":["Espace"],"shop":false}]}',
  '- gallery, mosaïque de captures (trois tuiles, le reste en compteur, agrandissement au clic) : {"type":"gallery","images":[{"src":"https://…","caption":"Mode Game Master"}]}',
  '- compare, grille de notes en jauges, la meilleure par critère soulignée : {"type":"compare","max":5,"criteria":["Graphismes","Bots","Manette"],"rows":[{"label":"Arma Reforger","href":"https://…","scores":[4,5,4]}]}',
  '- choice, faire choisir une ou plusieurs options (2 à 12), ta note devient une jauge et l\'utilisateur peut noter son envie sur 5 pour chaque option retenue : {"type":"choice","question":"Quelle base ?","multiple":false,"options":[{"label":"PostgreSQL","detail":"Transactions, déjà en prod","recommended":true,"score":8,"image":"https://…"},{"label":"SQLite","detail":"Zéro serveur","score":5}]}',
  '- chart, une seule échelle : {"type":"chart","kind":"bar","title":"CA mensuel","unit":"k€","labels":["janv.","févr."],"series":[{"name":"2026","values":[12,15]}]}. kind : bar, hbar, line, area, donut (une série, 8 parts au plus).',
  '- stats, chiffres clés : {"type":"stats","items":[{"label":"Conversions","value":"1 240","delta":"+8 %","tone":"good","hint":"sur 30 jours"}]}',
  "Notes : 8 (sur 10 par défaut), \"4/5\" ou \"99 %\". Tons de badge : good, warn, bad, accent, neutral.",
  "Produit qu'on peut acheter (livre, vêtement, objet, jeu physique) : \"shop\": true ajoute des liens de recherche Amazon et Vinted sur le titre et l'auteur, ou \"shop\": \"requête précise\".",
  "Images en https uniquement, jamais inventées : appelle l'outil find_image du serveur pupitre (kind book, game ou any ; screenshots pour une gallery de jeu) et reprends l'URL rendue, ou prends l'og:image d'une page lue. Une image introuvable s'omet : Pupitre affiche alors l'initiale.",
  "Chaque valeur d'un graphique, d'une note ou d'un chiffre clé vient d'une source lue ou d'un jugement annoncé comme tel. Textes courts. Les décisions de fin de réponse restent dans le bloc TODO.",
].join("\n");

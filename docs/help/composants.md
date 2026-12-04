# Composants interactifs

L'agent peut afficher des composants natifs au milieu de sa réponse : des
fiches illustrées, un classement, des cartes, une mosaïque d'images, une grille
comparative, un choix stylisé, un graphique ou des chiffres clés. Il les écrit
dans un bloc ` ```pupitre-ui ` qui contient un objet JSON ; Pupitre les dessine
avec ses couleurs et son thème.

Les notes deviennent des jauges : sur 10, sur 5 ou en pourcentage. La même
jauge apparaît dans les blocs *TODO* et *FOLLOW-UP* quand une ligne se termine
par une note comme « 8/10 ».

Un choix fait dans un composant s'ajoute au message suivant, sous « Ma réponse
au composant », à côté des actions cochées. Tu peux compléter la ligne avant
d'envoyer. Sur cette page d'aide, les composants réagissent mais n'écrivent
rien.

## Fiches et classements

Une fiche porte une vignette, un titre lié, un sous-titre, une description,
des points forts et faibles (six de chaque au plus), des métadonnées, un badge, une note
et des liens. Pour un essai, le badge donne le courant de l'auteur, et la
description présente le livre puis, dans un second paragraphe, la position de l'auteur.
Pour un produit, les liens Amazon et Vinted cherchent le titre et l'auteur.
Les notes du public (Babelio, Allociné, Steam…) s'affichent en étoiles, avec
leur moyenne ramenée sur 5 quand plusieurs sites sont cités.

Quand l'agent ne donne pas d'image, Pupitre la cherche lui-même : l'image
d'aperçu de la page liée (affiche, jaquette, visuel du site), ou une couverture,
une jaquette de jeu ou un dépôt GitHub d'après le titre.

```pupitre-ui
{"type":"list","title":"Trois classiques à relire","ranked":true,"items":[{"title":"L'Étranger","subtitle":"Albert Camus · 1942","href":"https://openlibrary.org/isbn/9782070360024","image":"https://covers.openlibrary.org/b/isbn/9782070360024-M.jpg?default=false","description":"Meursault, employé à Alger, tue un homme sur une plage sans pouvoir dire pourquoi. Un roman court et sec qui pose la question de l'absurde mieux que n'importe quel essai.","pros":["120 pages, se lit en une soirée","Une écriture qui ne vieillit pas","Une première phrase devenue célèbre","Le procès renverse la lecture"],"cons":["Narrateur volontairement froid","Peu d'action avant le meurtre","L'Arabe tué reste sans nom"],"meta":["Roman","Folio"],"score":"9/10","badge":{"label":"Court","tone":"good"},"ratings":[{"source":"Site A (exemple)","value":"3,9/5"},{"source":"Site B (exemple)","value":"4/5"}],"shop":true},{"title":"Germinal","subtitle":"Émile Zola · 1885","href":"https://openlibrary.org/isbn/9782253004226","image":"https://covers.openlibrary.org/b/isbn/9782253004226-M.jpg?default=false","description":"La grève des mineurs de Montsou, racontée de l'intérieur. Le roman social par excellence, dur mais haletant dès que la grève éclate.","pros":["Personnages inoubliables","Scènes de foule saisissantes","Un monde ouvrier documenté sur place","Une fin qui reste ouverte"],"cons":["Long, 600 pages","Premier tiers descriptif","Beaucoup de noms à retenir"],"meta":["Roman","Livre de Poche"],"score":"8/10","badge":{"label":"Long","tone":"warn"},"shop":true},{"title":"Dune","subtitle":"Frank Herbert · 1965","href":"https://openlibrary.org/isbn/9782266320481","image":"https://covers.openlibrary.org/b/isbn/9782266320481-M.jpg?default=false","description":"Politique, écologie et religion sur une planète désertique où se joue le sort d'un empire. Le premier tome se suffit à lui-même.","pros":["Univers d'une richesse rare","Intrigue politique à plusieurs camps","Écologie au cœur du récit"],"cons":["Vocabulaire inventé au début","Peu d'humour","Glossaire utile en annexe"],"meta":["Science-fiction","Pocket"],"score":"8/10","shop":true}]}
```

Sans image ni description, la liste devient un tableau de classement compact.

```pupitre-ui
{"type":"list","title":"Exemple : un classement personnel","ranked":true,"items":[{"title":"Kenshi","subtitle":"2018","value":"9,5"},{"title":"Mount & Blade II: Bannerlord","subtitle":"2022","value":"9"},{"title":"X4: Foundations","subtitle":"2018","value":"8,5"},{"title":"Arma 3","subtitle":"2013","value":"8"}]}
```

## Cartes illustrées

```pupitre-ui
{"type":"cards","items":[{"title":"X4: Foundations","body":"Pour bâtir un empire économique dans l'espace.","image":"https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/392160/header.jpg","href":"https://store.steampowered.com/app/392160","badge":{"label":"Coup de cœur","tone":"accent"}},{"title":"Kenshi","body":"Partir de rien et finir à la tête d'une faction.","image":"https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/233860/header.jpg","href":"https://store.steampowered.com/app/233860"},{"title":"Bannerlord","body":"Le souverain qui commence simple aventurier.","image":"https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/261550/header.jpg","href":"https://store.steampowered.com/app/261550"}]}
```

## Mosaïque d'images

Trois tuiles, le reste en compteur. Un clic agrandit l'image.

```pupitre-ui
{"type":"gallery","title":"Arma Reforger","images":[{"src":"https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1874880/ss_70d3b4416f7c191d01b96253957bee9b6cab47be.600x338.jpg","caption":"Le champ de bataille"},{"src":"https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1874880/ss_e89540e53a4969f3de49ad6238fe29ff859ecfd2.600x338.jpg"},{"src":"https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1874880/ss_c09c59c3d65086cc4020fd55659cc5ffaaa79333.600x338.jpg"},{"src":"https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1874880/ss_3f3ff3f68acb3194931fb6cffd4565325c98d833.600x338.jpg"},{"src":"https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1874880/ss_f7ea90e5ffd1c59453b358fa446eb0b1759ba9c7.600x338.jpg"}]}
```

## Grille comparative

Chaque note est une jauge ; la meilleure de chaque critère est soulignée.

```pupitre-ui
{"type":"compare","title":"Comparatif selon tes critères","detail":"Évaluation personnelle sur 5","max":5,"criteria":["Graphismes","Bots","Mods","Manette"],"rows":[{"label":"Arma Reforger","scores":[4,5,5,4]},{"label":"Arma 3","scores":[3,5,5,1]},{"label":"Kenshi","scores":[2,5,5,2]}]}
```

## Choix

Une ou plusieurs réponses ; la recommandation et la note de l'agent sautent
aux yeux.

```pupitre-ui
{"type":"choice","question":"Quel stockage pour les brouillons ?","multiple":true,"options":[{"label":"SQLite du sidecar","detail":"Déjà sauvegardé avec le reste des données","recommended":true,"score":8},{"label":"localStorage du front","detail":"Zéro code serveur, perdu au changement de machine","score":5},{"label":"Fichiers Markdown","detail":"Lisibles hors de Pupitre, plus lents à indexer","score":4}]}
```

## Graphiques et chiffres clés

Barres, barres horizontales, courbes, aires et anneau. Le bouton **Tableau**
montre les valeurs exactes ; le survol et les flèches du clavier aussi.

```pupitre-ui
{"type":"chart","kind":"bar","title":"Exemple : tours par jour","detail":"Données fictives","labels":["lun.","mar.","mer.","jeu.","ven.","sam.","dim."],"series":[{"name":"Claude","values":[42,51,38,60,47,12,9]},{"name":"Codex","values":[18,22,25,19,30,4,2]}]}
```

```pupitre-ui
{"type":"stats","title":"Exemple : ce mois-ci","items":[{"label":"Conversations","value":"184","delta":"+12 %","tone":"good","hint":"contre 164 en octobre"},{"label":"Coût moyen d'un tour","value":"0,08 $","delta":"-0,02 $","tone":"good"},{"label":"Tours en échec","value":"7","delta":"+3","tone":"bad"}]}
```

## Encadrés

Une citation qui commence par `[!TIP]`, `[!NOTE]`, `[!IMPORTANT]`,
`[!WARNING]` ou `[!CAUTION]` devient un encadré coloré. Le texte qui suit sur
la même ligne lui sert de titre.

> [!TIP] Verdict
> La chaîne tient de bout en bout : huit accès sur dix répondent.

> [!WARNING]
> L'API payante est à court de crédit.

## Rapports

Un rapport, un audit ou une étude que l'agent publie en Markdown se lit dans
le fil comme une réponse, sans cadre de document, avec ces mêmes composants.
Il se range aussi dans les pièces jointes de la conversation. Pour une page HTML
sur mesure, demande-la à l'agent : elle garde sa carte avec aperçu et plein écran.

Les captures et les vidéos citées par leur chemin local sont copiées dans
Pupitre au moment de la publication. Deux médias seuls sur une ligne se placent
côte à côte, l'avant à gauche ; un clic les agrandit et les flèches passent de
l'un à l'autre. La méthode et les données brutes se replient dans une section
`<details>` que tu ouvres d'un clic.

<details>
<summary>Exemple de section repliée</summary>

| Moteur | Statut |
|---|---|
| Exa | répond |
| Tavily | répond |

</details>

## Panneau de fin de réponse

Les blocs *TODO* et *FOLLOW-UP* d'une réponse se rangent dans un même panneau :
ce qui revient à toi à gauche, ce que l'agent peut enchaîner à droite. Ce que
tu coches compose le message ; « Envoyer la sélection » l'envoie sans repasser
par le composeur.

## Pour l'agent

Le catalogue complet est transmis par le serveur MCP Pupitre, et un résumé
accompagne chaque message. Les images viennent d'une source lue, jamais d'une
URL inventée ; une image qui ne charge pas laisse place à l'initiale du titre.
Un bloc illisible s'affiche comme une erreur avec sa source, sans casser le
reste de la réponse.

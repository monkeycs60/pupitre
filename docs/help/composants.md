# Composants interactifs

L'agent peut afficher des composants natifs au milieu de sa réponse : un choix
stylisé, un paquet de cartes à trier, un graphique, des chiffres clés ou des
cartes d'information. Il les écrit dans un bloc ` ```pupitre-ui ` qui contient
un objet JSON ; Pupitre les dessine avec ses couleurs et son thème.

Ce que tu choisis ou tries s'ajoute au message suivant, sous « Ma réponse au
composant », à côté des actions cochées des blocs *TODO* et *FOLLOW-UP*. Tu
peux compléter la ligne avant d'envoyer. Sur cette page d'aide, les composants
réagissent mais n'écrivent rien.

## Choix

Une ou plusieurs réponses, avec une recommandation et une note sur 10.

```pupitre-ui
{"type":"choice","question":"Quel stockage pour les brouillons ?","multiple":false,"options":[{"label":"SQLite du sidecar","detail":"Déjà sauvegardé avec le reste des données","recommended":true,"score":8},{"label":"localStorage du front","detail":"Zéro code serveur, perdu au changement de machine","score":5},{"label":"Fichiers Markdown","detail":"Lisibles hors de Pupitre, plus lents à indexer","score":4}]}
```

```pupitre-ui
{"type":"choice","question":"Quels écrans tester sur mobile ?","multiple":true,"options":["Fil de conversation","Composeur","Tableau de bord",{"label":"Réglages","tags":["rarement ouvert"]}]}
```

## Cartes à trier

Glisse la carte à droite pour la garder, à gauche pour l'écarter. Les flèches
du clavier font de même et la touche retour arrière annule le dernier tri. À la
fin, un clic sur une carte la fait changer de colonne.

```pupitre-ui
{"type":"swipe","title":"Pistes pour accélérer le fil","cards":[{"title":"Virtualiser les longs blocs de code","body":"Les blocs de plus de 400 lignes ne rendent que la partie visible.","meta":"Performance","tags":["1 j"],"score":7},{"title":"Précharger la conversation suivante","body":"Le fil voisin est chargé pendant la lecture.","meta":"Navigation","tags":["½ j"]},{"title":"Compresser les captures","body":"WebP au lieu de PNG pour les médias du fil.","meta":"Stockage","tags":["2 h"],"score":6}]}
```

## Graphiques

Barres, barres horizontales pour un classement, courbes, aires et anneau. Le
bouton **Tableau** montre les valeurs exactes ; le survol et les flèches du
clavier aussi.

```pupitre-ui
{"type":"chart","kind":"bar","title":"Tours par jour","detail":"Semaine du 23 novembre","labels":["lun.","mar.","mer.","jeu.","ven.","sam.","dim."],"series":[{"name":"Claude","values":[42,51,38,60,47,12,9]},{"name":"Codex","values":[18,22,25,19,30,4,2]}]}
```

```pupitre-ui
{"type":"chart","kind":"line","title":"Temps de réponse médian","unit":"s","labels":["sept.","oct.","nov.","déc."],"series":[{"name":"Stable","values":[9.4,7.1,5.2,4.8]},{"name":"Dev","values":[8.8,6.0,4.1,3.6]}]}
```

```pupitre-ui
{"type":"chart","kind":"donut","title":"Répartition des quotas","unit":"%","labels":["Claude","Codex","Grok","OpenCode Go"],"series":[{"name":"Part","values":[58,27,9,6]}]}
```

## Chiffres clés et cartes

```pupitre-ui
{"type":"stats","title":"Ce mois-ci","items":[{"label":"Conversations","value":"184","delta":"+12 %","tone":"good","hint":"contre 164 en octobre"},{"label":"Coût moyen d'un tour","value":"0,08 $","delta":"-0,02 $","tone":"good"},{"label":"Tours en échec","value":"7","delta":"+3","tone":"bad"}]}
```

```pupitre-ui
{"type":"cards","title":"Sources","items":[{"title":"A2UI","body":"Le format déclaratif de Google pour qu'un agent décrive une interface.","meta":"Standard","href":"https://a2ui.org"},{"title":"Recharts","body":"La bibliothèque de graphiques de l'agent Affilae.","meta":"Bibliothèque","tags":["React"]}]}
```

## Pour l'agent

Le catalogue complet est transmis par le serveur MCP Pupitre, et un résumé
accompagne chaque message. Un bloc illisible s'affiche comme une erreur avec sa
source, sans casser le reste de la réponse.

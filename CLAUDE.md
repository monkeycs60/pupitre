## Installation sur un nouvel ordinateur

Pour une demande d’installation ou de configuration de Pupitre, lire [SETUP.md](SETUP.md) avant de commencer. Le setup installe Claude Code, Codex et le skill agent-browser pour les ordinateurs Linux et Mac. Les connexions aux comptes et l’autorisation Chrome restent interactives.

# Règles du dépôt

## Chantier backend : le sidecar en développement

Le port 4820 appartient à l'instance stable et ne doit jamais être pris par un
script de développement. `bun run dev:sidecar` et
`bun run dev:sidecar:watch` visent l'instance dev sur 4821, avec les données
séparées de `~/.local/share/pupitre-dev`.

Ces commandes sont utilisables depuis une conversation Pupitre stable :
redémarrer la dev ne coupe aucun tour stable. Une modification backend se
vérifie avec la dev et le front Vite sur `http://localhost:5173`.

Plusieurs conversations partagent ce sidecar dev : le tuer coupe leurs
vérifications en cours. Relance-le avec `bun run dev:sidecar`, jamais en tuant
le process du port : la commande ne fait rien quand un sidecar dev sain et à
jour répond déjà, et remplace un sidecar absent ou périmé. `--force` le
remplace quand même. Chaque instance tient son journal en ajout dans son
dossier de données (`~/.local/share/pupitre-dev/sidecar.log`, et
`~/.local/share/pupitre/sidecar.log` pour la stable) : heure et cause de
chaque arrêt (signal, éviction, exception, promesse rejetée).

Le sidecar dev lancé par Tauri n'a pas de watch automatique. `dev:sidecar`
laisse choisir le moment du redémarrage ; `dev:sidecar:watch` relance à chaque
sauvegarde. Aucun changement de source n'atteint la stable sans promotion.
Seul l'utilisateur déclenche `bun run promote` ou le bouton « Promouvoir cette
version » dans les réglages de la dev.

## Vérifier dans le navigateur, pas seulement dans les tests

Toute affirmation sur ce que l'interface **fait** se vérifie dans l'app qui
tourne, avant d'être annoncée — qu'il s'agisse d'un correctif ou d'une
fonctionnalité ajoutée. Un test vert prouve qu'une fonction rend ce qu'on lui a
demandé de rendre ; il ne prouve pas que l'écran est juste.

Vite sert le même front que l'app sur `http://localhost:5173`, avec
rechargement à chaud : ouvre-le avec Claude in Chrome. **Aucun redémarrage du
sidecar n'est nécessaire pour un changement d'UI**, donc cette vérification
reste permise depuis une conversation Pupitre.

- **Mesure dans le DOM, ne te fie pas à l'œil.** Deux bugs du graphe Git sont
  passés sous des captures zoomées avant d'être trouvés en comparant des
  coordonnées : 185 lignes sur 186 étaient coupées. Compte les éléments, lis
  leurs attributs, confronte-les à ce que tu affirmes.
- **Prends une capture et joins-la** à la réponse : elle vaut mieux que la
  description du résultat.
- **Lance les deux suites.** `cd sidecar && bun test` ne joue pas les tests de
  l'UI ; `cd ui && bun test` les exécute (happy-dom + testing-library).
- Sur un composant, cherche la contradiction plutôt que la confirmation : le
  compte d'éléments attendu, l'absence de doublon, la continuité d'un tracé.
- **Une vue lourde dans le fil se mesure dans WebKitGTK**, le moteur de l'app
  Linux : `bun run measure:webkit --project <nom> --conversation <titre>`.
  Chrome est resté fluide là où l'app tombait à 4 images/s. La commande
  refuse un Vite qui sert une version figée des fichiers.
- **Un changement de la barre latérale, du rail, des animations d'entrée ou
  d'App se vérifie au clic** : `bun run measure:webkit --scenario switch
  --project pupitre --other-project affilae-mono` passe d'une conversation et
  d'un projet à l'autre sur un écran virtuel et échoue au-delà des budgets.
  La refonte du 05/12 avait doublé ces temps sans qu'aucun test ne bouge.

## Fin de tâche et Git

- À la fin de toute tâche qui modifie le dépôt, vérifie les changements et les tests pertinents, puis crée un commit descriptif avant de rendre la main.
- Pousse le commit seulement si l’utilisateur l’a demandé explicitement ou si la tâche prévoit une publication.
- Ne mélange pas de changements hors périmètre dans un commit sans confirmation explicite.

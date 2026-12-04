## Installation sur un nouvel ordinateur

Pour une demande d’installation ou de configuration de Pupitre, lire [SETUP.md](SETUP.md) avant de commencer. Le setup installe Claude Code, Codex et le skill agent-browser pour les ordinateurs Linux et Mac. Les connexions aux comptes et l’autorisation Chrome restent interactives.

# Interface

## Documents de réflexion

- Pour présenter un audit, un brainstorming, un plan, une roadmap ou une approche structurée qui deviendrait longue dans la réponse, écris un Markdown dans `/tmp` et publie-le avec `publish_document` : Pupitre le rend nativement avec ses composants, et importe les captures et vidéos citées par chemin local. Réserve le document HTML autonome à une mise en page que le Markdown ne permet pas.
- Regroupe le CSS, le JavaScript et les assets nécessaires dans un seul fichier portable, vérifie son rendu avant de le remettre, puis fournis un lien direct vers le document.
- Ne versionne le document dans le dépôt que si l'utilisateur demande explicitement une version durable.

## Menus imbriqués

- Ancre chaque sous-menu au bouton qui l’ouvre, avec un conteneur local `position: relative` et un sous-menu `position: absolute` (`top: 0; left: calc(100% + 8px)`). Ne les aligne jamais globalement par rapport au bas ou au haut du menu parent : la hauteur de son contenu varie et décale alors le sous-menu.

## Chantier backend : le sidecar en développement

- Le port 4820 appartient à l'instance stable et ne doit jamais être pris par un script de développement. `bun run dev:sidecar` et `bun run dev:sidecar:watch` visent exclusivement l'instance dev sur 4821, avec les données séparées de `~/.local/share/pupitre-dev`.
- Ces commandes sont utilisables depuis une conversation Pupitre stable : redémarrer la dev ne coupe aucun tour de la stable. Une modification backend se vérifie avec la dev et le front Vite sur `http://localhost:5173`.
- Plusieurs conversations partagent le sidecar dev : le tuer coupe leurs vérifications en cours. Relance-le avec `bun run dev:sidecar`, jamais en tuant le process du port : la commande ne fait rien quand un sidecar dev sain et à jour répond déjà, et remplace un sidecar absent ou périmé ; `--force` le remplace quand même. Chaque instance tient son journal en ajout dans son dossier de données (`~/.local/share/pupitre-dev/sidecar.log`, `~/.local/share/pupitre/sidecar.log` pour la stable).
- Le sidecar dev lancé par Tauri n'a pas de watch automatique. Utilise `dev:sidecar` pour choisir le moment du redémarrage ou `dev:sidecar:watch` pour le relancer à chaque sauvegarde.
- Aucun changement de source n'atteint la stable sans promotion. Seul l'utilisateur déclenche `bun run promote` ou le bouton « Promouvoir cette version » dans les réglages de la dev.

## Vérifier dans le navigateur, pas seulement dans les tests

- Toute affirmation sur ce que l'interface **fait** se vérifie dans l'app qui tourne avant d'être annoncée, correctif comme fonctionnalité ajoutée. Un test vert prouve qu'une fonction rend ce qu'on lui a demandé ; il ne prouve pas que l'écran est juste.
- Vite sert le même front que l'app sur `http://localhost:5173`, avec rechargement à chaud : ouvre-le avec Claude in Chrome. Un changement d'UI n'exige **aucun redémarrage du sidecar**, donc cette vérification reste permise depuis une conversation Pupitre.
- **Mesure dans le DOM plutôt que de juger à l'œil** : compte les éléments, lis leurs attributs, confronte-les à ce que tu affirmes. Deux bugs du graphe Git sont passés sous des captures zoomées avant d'être trouvés en comparant des coordonnées — 185 lignes sur 186 étaient coupées.
- Prends une capture et joins-la à la réponse : elle vaut mieux que la description du résultat.
- Lance les deux suites : `cd sidecar && bun test` ne joue pas les tests de l'UI, que `cd ui && bun test` exécute (happy-dom + testing-library).
- Cherche la contradiction plutôt que la confirmation : compte d'éléments attendu, absence de doublon, continuité d'un tracé.

## Fin de tâche et Git

- À la fin de toute tâche qui modifie le dépôt, vérifie les changements et les tests pertinents, puis crée un commit descriptif avant de rendre la main.
- Pousse le commit seulement si l’utilisateur l’a demandé explicitement ou si la tâche prévoit une publication.
- Ne mélange pas de changements hors périmètre dans un commit sans confirmation explicite.

## Instance VPS

- Pour modifier ou mettre à jour Pupitre depuis le VPS, ou lorsqu'une demande mentionne le S26, lire d'abord `docs/MOBILE-VPS.md`. Cette procédure couvre aussi la formulation « commit, push et promote ».
- Dans ce contexte, « promote » signifie terminer les changements, vérifier le commit du dépôt source VPS puis guider Clément dans la console de secours. L'agent du VPS ne peut pas appliquer ou confirmer lui-même la mise à jour. Ne pas annoncer une promotion accomplie après un commit ou un push.
- Sur `/home/pupitre/projects/pupitre`, modifier et commiter le projet suffit pour préparer une nouvelle version depuis « Mises à jour et secours ». Ne pas lancer `bun run promote` : cette commande concerne le bureau, pas le serveur.
- Le parcours VPS est décrit dans `docs/SERVER.md`. Il compile, teste et propose une copie isolée avant application. La confirmation passe par la console indépendante sur le port HTTPS 8443 ; sans confirmation sous trois minutes, les données et la version précédentes sont restaurées.
- Ne pas remplacer les fichiers sous `/opt/pupitre-control`, les unités administrateur ou les versions gelées. Une mise à jour de Pupitre change uniquement le sidecar et l'interface. Le secours doit rester indépendant de la version qui est en cours de test.

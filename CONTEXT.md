# Pupitre

Pupitre pilote les CLIs Claude Code et Codex par conversations rattachées à des projets.

## Language

### Instances

**Instance stable** :
La version compilée et figée de Pupitre utilisée au quotidien, sur le port 4820
et les données `~/.local/share/pupitre`.
_Avoid_ : prod, release

**Instance dev** :
La version issue des sources vivantes, dédiée au développement de Pupitre, sur
le port 4821 et les données `~/.local/share/pupitre-dev`.
_Avoid_ : staging, sandbox

**Promotion** :
La construction puis la bascule atomique d'une version dev vers l'instance
stable, après attente de ses activités en cours.
_Avoid_ : déploiement, mise en prod

**Pastille d'instance** :
L'indicateur de la barre de titre qui nomme l'instance, le SHA du sidecar et la
présence éventuelle de sources périmées.


**Carte de travail** :
La carte du fil qui montre le travail d'une conversation, ou à défaut celui de
son Ticket : commits par dépôt, diffs à relire et ouverture dans VS Code. C'est
là qu'on relit un Ticket.
_Avoid_ : Atelier Git, vue Code (surfaces retirées), guichet

### Éditeur

**Fenêtre Ticket** :
La fenêtre VS Code unique où Pupitre montre un Ticket, ses worktrees dans
chaque dépôt, et qu'il réutilise d'un Ticket à l'autre ; son titre porte la clé
et le nom du Ticket.
_Avoid_ : fenêtre de conversation, fenêtre du worktree

**Fenêtre du projet** :
La fenêtre VS Code ouverte sur le dossier principal du projet, vue d'ensemble de
tous ses dépôts ; Pupitre y ouvre des fichiers mais ne la bascule jamais sur un
Ticket.
_Avoid_ : fenêtre principale, workspace

### Tableau de bord

**Tableau de bord** :
La vue de projet qui présente tickets, déploiements et MR à relire, chaque ligne avec ses actions d'agent.
_Avoid_ : dashboard, agrégateur, poste

**Ticket** :
L'unité de travail d'un projet, quelle que soit sa source — tâche ClickUp (`TECH-XXXXX`), item Notion, ou simple branche. Agrège branche, MR, pipeline, déploiements, conversations et notes.
_Avoid_ : tâche (réservé à ClickUp), issue, carte

**Commande de lancement** :
Une commande nommée du projet, lancée sans conversation ni quota, suivie dans le bloc Serveurs de la sidebar.

### Providers

**Provider** :
Le harnais qui exécute le tour et l'abonnement qu'il consomme. Le nom affiché dit le harnais : « Reasonix » couvre à la fois l'abonnement OpenCode Go et le modèle local `qwen4-local`. Les jauges de quota, elles, nomment l'abonnement.
_Avoid_ : moteur, agent (l'agent est le tour, pas l'abonnement)

**OpenCode Go** :
L'abonnement consommé par la clé interne `reasonix` : quota lu sur `opencode.ai/zen/go/v1/usage` avec `OPENCODE_API_KEY`, modèles servis par `opencode.ai/zen/go` (dont `go41`), tours exécutés par le CLI `reasonix`. Affiché « OpenCode Go » dans la barre de quotas seulement ; ailleurs, le provider s'affiche « Reasonix ».
La même clé lance aussi `qwen4-local`, modèle par défaut de Reasonix : un Qwen4 35B servi sur le PC par llama.cpp (`http://127.0.0.1:8080/v1`, service `qwen4`) : il ne consomme aucun abonnement ni quota. Le sidecar démarre ce service quand un tour le choisit, l'arrête après 30 min sans requête, et la jauge prend la taille de contexte annoncée par `/props`.
_Avoid_ : ReasonX, Zen, OpenCode Go pour nommer le provider (il sert aussi Qwen4 local)

**Claude, Codex, Grok** :
Les trois autres abonnements. Leur CLI porte le même nom, d'où l'absence de parenthèses — sauf la marque de Codex, qui nomme l'abonnement (ChatGPT) là où la réglette nomme le CLI.

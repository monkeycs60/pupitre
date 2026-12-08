# Pupitre sur un serveur privé

L'interface compilée fonctionne dans un navigateur. Le sidecar reste sur
`127.0.0.1:4820` ; Nginx sert les fichiers statiques et relaie API, médias et
WebSocket sur `127.0.0.1:4880`. Tailscale Serve termine HTTPS et fournit
l'identité du visiteur. Aucun port Pupitre ne doit écouter sur une interface publique.

## Disposition sur le serveur

- Adresse : `https://<machine>.<tailnet>.ts.net/`, le nom DNS Tailscale de la machine. Le dépôt ne
  la contient pas ; sur le serveur, `server_name` dans `/etc/pupitre/nginx.conf` la donne.
- Accès depuis le téléphone : Tailscale connecté au compte autorisé, puis ouvrir
  l'adresse dans Chrome. Ajouter à l'écran d'accueil si souhaité.
- Compte Linux : `pupitre`, sans sudo et sans groupe Docker. Dossier privé
  `/home/pupitre` ; projets GitHub dans `/home/pupitre/projects`.
- Projet modifiable : `/home/pupitre/projects/pupitre`. Les versions en service
  sont compilées et protégées dans `/opt/pupitre/releases` ; le compte agent
  ne peut pas les réécrire. `/var/www/pupitre` pointe sur leur interface.
- Outils : `/opt/pupitre/bin/bun`, `/opt/pupitre/bin/claude`,
  `/home/pupitre/.local/bin/codex` et son compagnon `codex-code-mode-host`.
- Chrome : `/opt/pupitre/chrome/chrome`, binaire appartenant à root. Le profil
  AppArmor `scripts/server/chrome.apparmor` autorise ses namespaces sans désactiver
  la sandbox de Chrome ou les restrictions globales Ubuntu.
- `ab` et les skills du serveur utilisent un navigateur headless séparé par
  conversation. Les cookies et comptes du Chrome du PC n'y sont pas copiés.
- Les conversations du serveur sont indépendantes de celles du PC.

## Services

Installer les fichiers `scripts/server/*.service` et `*.timer` dans
`/etc/systemd/system`, puis lancer `systemctl daemon-reload` et activer
`pupitre`, `pupitre-web` et `pupitre-backup.timer`. Ces unités repartent au boot.
Le sidecar redémarre après une sortie, y compris après un crash.

Le compte agent est limité à deux cœurs CPU et 6 Gio de RAM, navigateur et
processus enfants compris. Il ne peut lire ni le dossier du compte administrateur
(`/home/ubuntu`) ni le socket Docker. Ces limites protègent les autres applications hébergées.

`PUPITRE_BACKGROUND_JOBS=on` conserve les routines et le suivi habituel.
`PUPITRE_CHANGELOG_JOBS=off` évite d'analyser automatiquement tout l'historique Git
des dépôts du serveur. Le rafraîchissement demandé explicitement reste disponible.

## Gateway et Tailscale

Remplacer `__HOST__` et `__LOGIN__` dans `scripts/server/nginx.conf.template`
par le nom DNS Tailscale et l'identité autorisée, puis enregistrer le résultat
dans `/etc/pupitre/nginx.conf`, appartenant à root.

```bash
sudo tailscale serve --bg --yes --https=443 http://127.0.0.1:4880
sudo tailscale serve status
```

Serve doit rester privé : ne pas utiliser Funnel. La configuration Nginx exige
l'identité injectée par Serve et refuse les origines tierces. Elle réécrit
l'origine uniquement après ces contrôles pour joindre le sidecar local.

## Conversations du PC et du VPS

Les deux instances gardent des historiques séparés. L'outil `read_conversation`
cherche aussi dans l'instance jumelle quand le réglage `peerInstance` est
renseigné : il essaie l'id puis le titre, et précise sur quelle instance il a
lu. Une jumelle éteinte rend la recherche incomplète, signalée à l'agent, sans
bloquer les résultats locaux. Les six dernières photos jointes à la
conversation suivent le texte, 3,75 Mo au plus chacune.

Chaque sidecar sert en lecture seule, sous `/api/peer/`, la recherche par titre,
le brief, la discussion complète et les photos jointes d'une conversation
(`conversations/<id>/media/<nom>`, refusé pour une image d'une autre
conversation). Aucune autre route n'y répond, ni aucune écriture.

Sur le VPS, Nginx expose déjà ces routes à l'identité autorisée. Sur le PC, ne
publier que ce préfixe, jamais tout le port 4820 :

```bash
sudo tailscale serve --bg --yes --https=8446 --set-path=/api/peer http://127.0.0.1:4820/api/peer
```

Puis renseigner la jumelle de chaque instance (adresse sans identifiants, nom
affiché à l'agent) :

```bash
# Sur le PC, vers le VPS
curl -X PUT http://127.0.0.1:4820/api/settings -H 'content-type: application/json' \
  -d '{"peerInstance":{"url":"https://<vps>.<tailnet>.ts.net","label":"le Pupitre du VPS (téléphone)"}}'
# Sur le VPS, vers le PC
curl -X PUT http://127.0.0.1:4820/api/settings -H 'content-type: application/json' \
  -d '{"peerInstance":{"url":"https://<pc>.<tailnet>.ts.net:8446","label":"le Pupitre du PC"}}'
```

`{"peerInstance": null}` coupe la recherche dans la jumelle.

## Application installée et notifications push

L'interface web s'installe comme application sur Android : Chrome, menu ⋮,
« Ajouter à l'écran d'accueil », puis « Installer ». Le service worker
`ui/public/sw.js` affiche les notifications push et, pour une navigation sans
réponse (machine éteinte, Pupitre fermé, ou 502 de Tailscale Serve), la page
`ui/public/offline.html`. Il ne met en cache que cette page.

Les notifications du canal de Pupitre (tâche longue, routine, notification
externe, rapport d'activité) partent aussi en Web Push vers chaque appareil
abonné. L'abonnement se fait dans Réglages, carte « Notifications de fin de
tâche », bouton « Activer sur cet appareil ». Le sidecar crée sa paire de clés
VAPID au premier usage ; clés et abonnements restent hors de `GET /api/settings`.
Seuls les services de notification connus (FCM, Mozilla, Apple, Windows) sont
acceptés comme destination. Un abonnement expiré (404 ou 410) est oublié.

## Ouvrir le Pupitre d'un PC depuis le téléphone

Le sidecar d'un PC peut servir sa propre interface au téléphone par une
passerelle, quand l'application tourne. Elle écoute sur `127.0.0.1`, derrière
Tailscale Serve, et n'accepte que :

- l'hôte et l'origine configurés ;
- l'identité Tailscale configurée (`Tailscale-User-Login`) ;
- les adresses Tailscale listées, lues dans `X-Forwarded-For`. Serve remplace
  ces en-têtes et celui d'identité par les valeurs réelles du client.

Les autres machines du même compte Tailscale, VPS compris, reçoivent un 403.
La passerelle relaie `/api`, `/media` et `/ws` vers le sidecar, comme le Nginx
du serveur, et sert l'interface de la release en service, copiée dans
`web/` à côté du binaire du sidecar à chaque promotion (`PUPITRE_WEB_ROOT`
la remplace). Le manifeste prend le nom configuré et l'icône orange
`icon-gateway-*.png`, pour que les deux applications installées se distinguent.

```bash
curl -X PUT http://127.0.0.1:4820/api/settings -H 'content-type: application/json' \
  -d '{"webGateway":{"port":4881,"host":"<pc>.<tailnet>.ts.net:8447","login":"<compte Tailscale>","allowedIps":["<IP Tailscale du téléphone>"],"name":"Pupitre PC"}}'
sudo tailscale serve --bg --yes --https=8447 http://127.0.0.1:4881
```

`tailscale status` donne l'adresse du téléphone. `{"webGateway": null}` arrête
la passerelle ; `sudo tailscale serve --https=8447 off` retire l'accès.
Les notifications push s'activent séparément sur chaque application installée.

## Comptes

Connecter les CLIs dans le compte `pupitre`, depuis son dossier personnel. Une
connexion OAuth propre au serveur évite que le renouvellement d'un cache copié
entre deux machines invalide l'autre installation.

```bash
sudo -u pupitre -H bash
cd ~
claude auth login
codex login
```

Le login Codex standard peut utiliser un tunnel SSH pour le callback
`127.0.0.1:1455`, ou `codex login --device-auth` si activé sur le compte.
Les validations de compte et de navigateur restent interactives.

Ne copier ni les accès de production, ni les configurations professionnelles.
Pour développer une application avec base de données, préparer une base dédiée ;
les bases applicatives de production restent hors de portée de ce compte.

## Sauvegardes

Chaque jour à 04:15 UTC, `pupitre-backup.timer` crée un snapshot SQLite à chaud
avec `VACUUM INTO`, puis archive ce snapshot avec documents et médias dans
`/home/pupitre/backups`. Les quatorze dernières archives sont conservées.
Les caches OAuth et jetons GitHub ne font pas partie de cette sauvegarde.

```bash
sudo systemctl start pupitre-backup.service
sudo journalctl -u pupitre-backup.service -n 10
```

Pour restaurer, arrêter `pupitre`, conserver une copie du dossier de données
actuel, extraire une archive dans un dossier temporaire et vérifier
`PRAGMA integrity_check`. Remplacer `pupitre.db`, `documents` et `media` avec
ceux de l'archive ; supprimer les anciens fichiers `pupitre.db-wal` et
`pupitre.db-shm`, rétablir le propriétaire `pupitre`, puis relancer le service.

Ces archives restent sur le VPS : elles ne protègent pas contre sa perte totale.
Une copie extérieure doit être configurée séparément.

## Maintenance et retour arrière

La console indépendante se trouve à
`https://<machine>.<tailnet>.ts.net:8443/`. La conserver en favori sur le
téléphone : elle ne dépend ni du sidecar, ni du front, ni du Nginx de Pupitre.
Elle possède sa propre unité `pupitre-control.service` et utilise Python fourni
par Ubuntu. Tailscale joint son socket Unix, accessible uniquement à root.
Les contrôles exigent l'identité Tailscale autorisée, une origine correcte et un
jeton anti-CSRF. Ils n'acceptent aucun chemin, commande shell ou argument libre.
Les appels provenant du VPS lui-même sont refusés : une version défaillante ne
peut pas confirmer sa propre mise à jour. La confirmation vient du téléphone
ou d'un autre appareil personnel connecté à Tailscale.

### Depuis le téléphone

Le [guide mobile et les consignes pour l'agent](MOBILE-VPS.md) donnent la phrase
à utiliser et précisent ce que « commit, push et promote » déclenche sur le VPS.

1. Dans le projet Pupitre du VPS, demander à l'agent de modifier le projet puis
   de créer un commit. Les modifications non commitées bloquent la préparation.
2. Ouvrir « Mises à jour et secours » dans la barre supérieure, puis
   « Préparer la version ». Les dépendances sont téléchargées sans leurs scripts
   d'installation, puis types, tests et compilation tournent dans un compte
   dédié sans réseau et sans accès à `/home` ou aux comptes des fournisseurs.
3. « Ouvrir le test » ouvre le port HTTPS 10000. Cette instance utilise un autre
   compte Linux et une copie des données ; les accès Claude et Codex n'y sont
   pas copiés. Les tests UI n'ouvrent aucun socket vers le véritable sidecar.
4. « Appliquer la version » refuse les agents encore actifs, arrête uniquement
   Pupitre, prend un instantané complet puis bascule vers les fichiers gelés.
5. Ouvrir Pupitre, vérifier le fonctionnement, puis confirmer dans le secours
   sous **trois minutes**. Sans confirmation, ou après trois sondes de santé
   en échec, le secours restaure automatiquement code et données précédents.

La préparation et le test ne remplacent pas la version en service. Le système
vérifie les empreintes de tous les fichiers avant une bascule. La confirmation
est requise même si les sondes répondent : une interface vide peut laisser le
backend fonctionner. Un redémarrage du secours ou du VPS pendant une mise à
jour non confirmée déclenche également la restauration, grâce à une transaction
enregistrée avant la première modification.

### Si Pupitre est cassé

Ouvrir directement le favori du secours. « Restaurer la précédente » remet la
version et l'instantané conservés avant la dernière promotion. « Redémarrer
Pupitre » conserve ses données. Le secours avancé permet d'arrêter les agents
encore actifs ou d'intervenir si leur état est impossible à lire. Il permet
aussi de restaurer la référence protégée lors de l'installation du secours.

**Une restauration rétablit les conversations à la date de son instantané.**
Le dossier remplacé est conservé sous
`/home/pupitre/.local/share/pupitre-retained-<timestamp>` ; les messages et
médias plus récents peuvent donc être récupérés par l'administrateur. Les
projets Git et les caches OAuth sont en dehors de ces instantanés et ne sont
pas remplacés. Les archives de restauration sont protégées dans
`/var/lib/pupitre-control`, hors de portée du compte agent.

Après confirmation, le redémarrage systemd et le retour manuel restent
disponibles. Le système ne restaure pas automatiquement un ancien instantané
plusieurs jours après une confirmation : cela remplacerait les données récentes
sans intervention. Les versions et instantanés ne sont pas purgés automatiquement.
La préparation refuse de démarrer quand moins de 3 Gio restent libres.

Une panne totale du VPS, du système ou de Tailscale nécessite SSH ou la console
de l'hébergeur. Les sauvegardes sur ce même serveur ne couvrent pas sa perte totale.

### Installer le secours sur cette architecture

L'installation initiale est une opération administrateur ; une mise à jour
normale de Pupitre ne réinstalle **jamais** le secours.

```bash
sudo bash scripts/server/control/install.sh \
  <machine>.<tailnet>.ts.net <login-tailscale>
```

Dans la console, préparer et ouvrir la version de référence, puis initialiser
la bascule vers les versions protégées :

```bash
sudo python3 /opt/pupitre-control/bootstrap.py
sudo systemctl status pupitre-control pupitre pupitre-web
```

`bootstrap.py` conserve l'ancien service et l'ancienne interface, et les rétablit
si cette première migration échoue. Les unités preview/build n'agissent que sur
leurs propres comptes. La production des autres applications et la stable du
PC ne sont pas modifiées. Le port 4820 du PC reste réservé à sa stable et
`bun run promote` reste exclusivement le parcours de promotion du bureau.

```bash
python3 -m unittest discover -s scripts/server/control -v
sudo journalctl -u pupitre-control -u pupitre-build -n 50
```

Pour retirer l'accès web, exécuter `sudo tailscale serve --https=443 off` et
arrêter `pupitre-web`. Les projets et conversations restent sur le disque.

Références : [Tailscale Serve et identité](https://tailscale.com/docs/features/tailscale-serve#identity-headers),
[authentification Codex sur un serveur](https://learn.chatgpt.com/docs/auth).

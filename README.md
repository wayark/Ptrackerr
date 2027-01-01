# Ptrackerr

Suivi de colis personnel et auto-hébergé. Les colis sont détectés automatiquement dans les mails de livraison Gmail, suivis chez les transporteurs, puis affichés sur un globe 3D.

![Trajet d'un colis d'Osaka à Lyon sur le globe](docs/colis.png)


## Ce que fait l'app

- **Détection automatique** : un nouveau mail de livraison crée ou met à jour le bon colis, sans numéro à saisir.
- **Actions à faire en premier** : colis à retirer, avec le code et la date limite, droits de douane, adresse à confirmer. Une demande dont l'expéditeur n'est pas vérifié est signalée comme suspecte.
- **Trajets sur le globe** : ceux d'un colis, ou de toute une catégorie. Un colis sans position connue reste dans la liste, sans position inventée.
- **Ajout manuel** : pour un mail jamais reçu ou un transporteur non pris en charge.
- **Gratuit** : aucun abonnement nécessaire.

| Une catégorie entière | Sur téléphone |
|---|---|
| ![Tous les trajets de la catégorie En cours](docs/categorie.png) | <img src="docs/mobile.png" alt="Version téléphone, avec un colis à retirer" width="260"> |

## Comment ça marche

```
Gmail (un label, en lecture seule)
        │  toutes les 2 h
        ▼
backend : lecture des mails ─► SQLite ◄─ suivi chez les transporteurs
        │  API HTTP
        ▼
app : liste, détail et globe
```

Chaque numéro est vérifié au plus une fois toutes les 6 heures, jusqu'à la livraison.

| Colis | Source du suivi |
|---|---|
| AliExpress (Cainiao) | Page de suivi publique de Cainiao |
| DHL, Chronopost, Colissimo, Mondial Relay et autres | [Ship24](https://www.ship24.com), offre gratuite : 10 nouveaux colis par mois |
| Amazon | Mails uniquement, donc sans position sur le globe |

## Essayer sans rien configurer

Il faut Node 24 ou plus et [pnpm](https://pnpm.io/fr/installation).

```sh
pnpm install
pnpm run demo
```

Puis ouvrir http://localhost:5173. Les colis sont fictifs et aucun compte n'est nécessaire.

## Installer

> [!WARNING]
> L'app n'a **pas de mot de passe**. Elle doit rester sur un réseau local ou derrière un VPN : ne pas ouvrir son port sur Internet.

### 1. Préparer Gmail

1. Créer un label `livraison`, et un filtre qui y range les mails des marchands et des transporteurs.
2. Activer la validation en deux étapes, puis créer un [mot de passe d'application](https://myaccount.google.com/apppasswords).

### 2. Configurer

Sur le serveur, copier [`compose.yaml`](compose.yaml) dans un dossier, avec [`.env.example`](.env.example) renommé en `.env` :

| Variable | Rôle |
|---|---|
| `IMAP_USER` | Adresse Gmail |
| `IMAP_APP_PASSWORD` | Mot de passe d'application |
| `IMAP_LABEL` | Label à lire, `livraison` par défaut |
| `SHIP24_API_KEY` | Clé Ship24, facultative. Sans elle, seuls les colis Cainiao sont suivis chez le transporteur |
| `DEST_POSTCODE` | Code postal, demandé par Mondial Relay |
| `SYNC_INTERVAL_HOURS` | Heures entre deux synchronisations, `2` par défaut |

### 3. Démarrer

```sh
docker compose up -d
```

L'app répond sur le port 3000. Pour la mettre à jour :

```sh
docker compose pull && docker compose up -d
```

Les données tiennent dans un fichier SQLite, dans le volume Docker `data` : c'est lui qu'il faut sauvegarder.

## Développer

Monorepo pnpm en TypeScript :

- `backend/` : lecture des mails, suivi, base et API (Fastify, SQLite intégré à Node)
- `app/` : interface (React, Vite, react-globe.gl)
- `shared/` : contrat d'API entre les deux (Zod)

Avec un fichier `.env` à la racine, lancer dans deux terminaux :

```sh
pnpm start      # backend, port 3000
pnpm run app    # interface, port 5173
```

| Commande | Effet |
|---|---|
| `pnpm run check` | Types et tests |
| `pnpm run sync` | Synchronise une fois |
| `pnpm run parcels` | Affiche les colis dans le terminal (`--mask` cache les numéros) |
| `pnpm run ingest --retry` | Relit les mails non reconnus, après l'ajout d'une règle |

Les règles de lecture des mails sont dans [`backend/src/extract/rules.ts`](backend/src/extract/rules.ts), une par expéditeur. À chaque push sur `main`, GitHub Actions lance les tests, puis construit et publie l'image Docker.

## Vie privée

- La boîte mail est ouverte en lecture seule : rien n'y est modifié, pas même l'état « lu ».
- Les numéros de suivi sont envoyés à Cainiao ou à Ship24, et le code postal à Ship24 pour Mondial Relay.
- Les noms de villes sont envoyés à [Nominatim](https://nominatim.openstreetmap.org) (OpenStreetMap), pour les placer sur le globe.
- L'interface ne charge rien depuis un site externe.

## Limites

- Les règles sont écrites pour les mails en français de quelques expéditeurs. Un mail inconnu est signalé dans l'app, et le colis peut être ajouté à la main.
- Le point d'accès de Cainiao n'est pas officiel : il peut changer sans prévenir. Les mails continuent alors d'alimenter le suivi.

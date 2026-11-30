# K Music Player

Lecteur de musique local, épuré, centré sur l'esthétique et les métadonnées (Windows).

## Installer

Téléchargez `K-Music-Player-Setup-x.y.z.exe` dans la dernière [version publiée](../../releases/latest), puis lancez-le. L'installateur n'est pas signé : si Windows affiche « Windows a protégé votre ordinateur », cliquez sur **Informations complémentaires**, puis **Exécuter quand même**.

## Développer

```powershell
npm install
npm start
```

Créer l'installateur (dans `dist/`) : `npm run dist`.

Au premier lancement, choisissez le dossier de votre bibliothèque. L'analyse est incrémentale : seuls les fichiers nouveaux ou modifiés sont relus.

## Navigation

- **Albums**, triés par artiste, titre, année, date d'ajout ou genre (avec sections)
- **Artistes** : discographie chronologique, biographie et artistes similaires via Last.fm
- **Genres** : mosaïques de pochettes, page dédiée par genre
- **Années** : frise de la bibliothèque, puis décennies et années
- **Morceaux** : table complète triable par colonne (format, durée, année…)
- **Recherche** globale (Ctrl+F), insensible aux accents

## Raccourcis

| Touche | Action |
|---|---|
| Espace | Lecture / pause |
| ← / → | Reculer / avancer de 10 s |
| Ctrl + ← / → | Titre précédent / suivant |
| Ctrl + ↑ / ↓ | Volume |
| S / R / M | Aléatoire / répétition / muet |
| N | Écran « en cours de lecture » |
| Q | Afficher / masquer la liste de lecture (à droite) |
| P | Mini-lecteur |
| Ctrl + A | Sélectionner tous les titres de la liste |
| Échap | Fermer la pochette agrandie ou l'écran « en cours » |
| Alt + ← | Retour |

Les touches multimédia du clavier et l'overlay Windows fonctionnent aussi.

## Last.fm

Réglages → Last.fm : créez une clé API sur https://www.last.fm/api/account/create, collez la clé et le secret, puis connectez votre compte.
Un titre est scrobblé après la moitié de sa durée ou 4 minutes d'écoute (titres de plus de 30 s). S'il n'y a pas de réseau, les scrobbles sont mis en file d'attente et envoyés plus tard.

## Corriger un album

Bouton **Corriger** sur la page d'un album, dans l'en-tête de la liste de lecture et dans l'écran « en cours ». Toujours un seul album à la fois.

1. Recherche sur MusicBrainz, Apple Music et Deezer (artiste et album modifiables).
2. Choix de l'édition, puis comparaison champ par champ : seuls les champs **vides** sont cochés par défaut ; vos valeurs existantes ne sont remplacées que si vous les cochez. Les valeurs proposées sont modifiables.
3. Choix de la pochette parmi celles trouvées (avec leur résolution), un fichier de votre disque, ou garder l'actuelle. Seule la pochette de face est remplacée.
4. Avant d'écrire, l'état complet de l'album (tags et images) est sauvegardé. **Restaurer** le remet tel qu'il était avant la dernière correction.

L'app envoie seulement le nom de l'artiste et de l'album à ces services, uniquement quand vous lancez une recherche.

## Formats

MP3, FLAC, AAC/M4A, Ogg Vorbis, Opus, WAV. Les fichiers AIFF et ALAC sont indexés, mais le moteur audio de Chromium ne sait probablement pas les lire (l'app affiche un message et passe au titre suivant). Le WMA n'est pas pris en charge.

## Pictos

Les pictos viennent de [Lucide](https://lucide.dev) (grille 24 px, contour arrondi). Seuls ceux utilisés sont extraits dans `src/renderer/icons.js`. Pour en ajouter un, déclarez-le dans `scripts/build-icons.js`, puis :

```powershell
npm run icons
```

## Données

La bibliothèque, les pochettes extraites, les miniatures et la configuration Last.fm sont stockées dans `%APPDATA%\K Media Player` (le dossier a gardé l'ancien nom de l'application pour ne rien perdre).

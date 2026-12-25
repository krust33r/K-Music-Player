<div align="center">

<img src="docs/logo.svg" width="88" alt="K Music Player">

# K Music Player

**Votre musique, rien d'autre.**
Un lecteur de musique local pour Windows, pensé pour celles et ceux qui ont une vraie bibliothèque : belles pochettes, métadonnées soignées, et une interface qui s'efface derrière la musique.

[![Dernière version](https://img.shields.io/github/v/release/krust33r/K-Music-Player?label=version&color=c6ff1a&labelColor=111111&style=for-the-badge)](../../releases/latest)
[![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-c6ff1a?labelColor=111111&style=for-the-badge)](../../releases/latest)
[![Téléchargements](https://img.shields.io/github/downloads/krust33r/K-Music-Player/total?label=t%C3%A9l%C3%A9chargements&color=c6ff1a&labelColor=111111&style=for-the-badge)](../../releases)

<br>

<img src="docs/screenshots/albums.jpg" alt="La bibliothèque, l'accent pris sur la pochette en cours de lecture">

<sub>L'interface prend la couleur de l'album en cours : ici <i>Unstable</i> d'Adema. Chaque capture de cette page a la sienne.</sub>

</div>

<br>

## Pourquoi K

Pas de streaming, pas de compte, pas de publicité : vos fichiers, sur votre disque. K lit les tags de chaque morceau et organise tout seul votre collection par artiste, album, genre et année, puis la met en scène, avec de grandes pochettes, une typographie affirmée et une couleur d'accent qui suit l'album que vous écoutez.

<br>

## Ce qu'il sait faire

<table>
<tr>
<td width="50%" valign="top">

### <img src="docs/icons/disc-3.svg" width="22" align="top"> Une bibliothèque qui se range toute seule
Albums, artistes, genres, années, morceaux, playlists. Chaque tri est découpé en groupes (lettres, années, mois d'ajout, genres, qualité, écoutes) ; un clic sur un en-tête ouvre la grille **Aller à** pour sauter n'importe où. Les orthographes de genres sont fusionnées, la bibliothèque se met à jour quand vos fichiers changent.

</td>
<td width="50%" valign="top">

### <img src="docs/icons/audio-waveform.svg" width="22" align="top"> En cours de lecture
Un écran plein cadre : la pochette et son vinyle en relief, où la musique se grave en lumière dans les sillons, et **11 visualiseurs audio** (topographie, spectre circulaire, spectrogramme, aurore, fractale en zoom infini, nébuleuse, sphère, ondes, kaléidoscope de la pochette, plasma, lasers) qui réagissent à la musique. Flèches ↑ / ↓ pour en changer. Un **égaliseur paramétrique** (6 bandes réglables sur la courbe, spectre en direct, préréglages, préampli anti-saturation) façonne le son.

</td>
</tr>
<tr>
<td valign="top">

### <img src="docs/icons/mic-vocal.svg" width="22" align="top"> Des pages artiste complètes
Photo, origine, années d'activité, **discographie complète** avec ce qui manque à votre collection, membres du groupe sur une frise, vos statistiques d'écoute, artistes similaires et un bouton **Radio**. Les données viennent de MusicBrainz et Deezer, vérifiées par vos propres albums.

</td>
<td valign="top">

### <img src="docs/icons/wand-sparkles.svg" width="22" align="top"> Un correcteur de tags qui réfléchit
La **correction automatique** trouve l'édition qui correspond vraiment à vos fichiers (par la durée et le titre de chaque piste), prend le meilleur de MusicBrainz, Apple Music et Deezer, détecte les **pistes dans le désordre** et vous montre un récapitulatif avant d'écrire quoi que ce soit. Sauvegarde et restauration incluses.

</td>
</tr>
<tr>
<td valign="top">

### <img src="docs/icons/sparkles.svg" width="22" align="top"> Une interface à votre mesure
Couleur d'accent fixe ou **automatique** (tirée de la pochette en cours), français ou anglais, trois **tailles d'interface** (du petit écran à la TV 4K), menus et tris affichés au choix, mini-lecteur toujours visible, plein écran.

</td>
<td valign="top">

### <img src="docs/icons/radio.svg" width="22" align="top"> Connecté quand vous le voulez
Scrobbling **Last.fm** (avec file d'attente hors ligne), statut **Discord** « Écoute… » avec la pochette, touches multimédia du clavier et contrôles de Windows. **Mises à jour automatiques** : les nouvelles versions vous sont proposées au lancement.

</td>
</tr>
<tr>
<td colspan="2" valign="top">

### <img src="docs/icons/disc-3.svg" width="22" align="top"> Vos CD aussi
Insérez un CD audio : il apparaît dans le menu, reconnu par **MusicBrainz** avec sa pochette, et se lit comme n'importe quel album. Un clic sur **Importer** le copie en **FLAC** ou en **MP3** avec [cyanrip](https://github.com/cyanreg/cyanrip) : chaque passage est relu jusqu'à obtenir une lecture identique, le décalage du lecteur est mesuré automatiquement, et chaque piste est comparée à la base **AccurateRip**. Les tags et la pochette sont écrits, les fichiers rangés selon le modèle de votre choix (`Artiste/Année - Album/01 - Titre`…), et l'album rejoint la bibliothèque.

</td>
</tr>
<tr>
<td colspan="2" valign="top">

### <img src="docs/icons/radio.svg" width="22" align="top"> Des milliers de radios
Plus de 60 000 webradios du répertoire ouvert [Radio Browser](https://www.radio-browser.info) : recherche, genres, radios populaires de votre pays, favoris, logos. Le titre diffusé s'affiche en direct (et peut être scrobblé sur Last.fm), les visualiseurs et l'égaliseur fonctionnent comme avec vos fichiers. Le menu Radios se masque dans Réglages → Interface.

</td>
</tr>
</table>

<br>

## En images

<table>
<tr>
<td width="50%"><img src="docs/screenshots/now-playing.jpg" alt="Écran en cours de lecture"><br><sub><b>En cours de lecture</b> : le son se grave en direct sur le vinyle, dans le bleu de la pochette de Revocation.</sub></td>
<td width="50%"><img src="docs/screenshots/visualizer-sphere.jpg" alt="Visualiseur sphère"><br><sub><b>Visualiseur « Sphère »</b> : des anneaux qui se soulèvent au rythme de la musique, entourés d'orbites.</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/visualizer-fractal.jpg" alt="Visualiseur fractale"><br><sub><b>Visualiseur « Fractale »</b> : une plongée sans fin dans un ensemble de Julia.</sub></td>
<td><img src="docs/screenshots/artist.jpg" alt="Page artiste"><br><sub><b>Page artiste</b> : photo, origine, discographie complète et ce qui vous manque.</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/artist-members.jpg" alt="Membres d'un groupe sur une frise"><br><sub><b>Membres</b> : qui a joué quoi, et quand.</sub></td>
<td><img src="docs/screenshots/tag-fixer.jpg" alt="Correction automatique d'un album"><br><sub><b>Correction automatique</b> : l'édition retenue, sa fiabilité, la source de chaque donnée.</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/jump-grid.jpg" alt="Grille Aller à"><br><sub><b>Aller à</b> : un clic sur un en-tête de groupe, et toute la bibliothèque est à portée.</sub></td>
<td><img src="docs/screenshots/settings.jpg" alt="Réglages"><br><sub><b>Réglages</b> : accent automatique, langue, taille et contenu de l'interface.</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/visualizer-nebula.jpg" alt="Visualiseur nébuleuse"><br><sub><b>Visualiseur « Nébuleuse »</b> : le gaz s'illumine avec le son, des étoiles filantes passent quand la musique change d'intensité.</sub></td>
<td><img src="docs/screenshots/radios.jpg" alt="Page Radios"><br><sub><b>Radios</b> : plus de 60 000 webradios, par genre ou populaires dans votre pays.</sub></td>
</tr>
</table>

<br>

## <img src="docs/icons/download.svg" width="24" align="top"> Installer

1. Téléchargez **`K-Music-Player-Setup-x.y.z.exe`** dans la [dernière version](../../releases/latest).
2. Lancez-le. L'installateur n'est pas signé : si Windows affiche « Windows a protégé votre ordinateur », cliquez sur **Informations complémentaires**, puis **Exécuter quand même**.
3. Au premier lancement, choisissez le dossier de votre musique. L'analyse ne relit ensuite que les fichiers nouveaux ou modifiés.

Les versions suivantes s'installent toutes seules : elles vous sont proposées au lancement (désactivable dans Réglages → Mises à jour).

**Lecteur par défaut** : l'installateur déclare K Music Player pour les fichiers MP3, FLAC, AAC / M4A, Ogg, Opus et WAV. Pour qu'un double-clic les ouvre dans K, allez dans Réglages → Lecteur par défaut → **Choisir K Music Player par défaut**, puis cliquez sur « Définir par défaut » dans la page de Windows qui s'ouvre. Un fichier hors de votre bibliothèque est lu sans y être ajouté.

**Formats lus** : MP3, FLAC, AAC / M4A, Ogg Vorbis, Opus, WAV. Les fichiers AIFF et ALAC sont indexés, mais le moteur audio intégré ne sait généralement pas les lire (l'app passe alors au titre suivant). Le WMA n'est pas pris en charge.

<br>

## <img src="docs/icons/keyboard.svg" width="24" align="top"> Raccourcis

| Touche | Action |
|---|---|
| <kbd>Espace</kbd> | Lecture / pause |
| <kbd>←</kbd> / <kbd>→</kbd> | Reculer / avancer de 10 s |
| <kbd>Ctrl</kbd> + <kbd>←</kbd> / <kbd>→</kbd> | Titre précédent / suivant |
| <kbd>Ctrl</kbd> + <kbd>↑</kbd> / <kbd>↓</kbd> | Volume |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Visualiseur précédent / suivant (écran « en cours ») |
| <kbd>S</kbd> / <kbd>R</kbd> / <kbd>M</kbd> | Aléatoire / répétition / muet |
| <kbd>N</kbd> | Écran « en cours de lecture » |
| <kbd>Q</kbd> | Liste de lecture (à droite) |
| <kbd>P</kbd> | Mini-lecteur |
| <kbd>E</kbd> | Égaliseur |
| <kbd>Ctrl</kbd> + <kbd>F</kbd> | Rechercher |
| <kbd>Ctrl</kbd> + <kbd>A</kbd> | Sélectionner tous les titres de la liste |
| <kbd>F11</kbd> | Plein écran |
| <kbd>Alt</kbd> + <kbd>←</kbd> / <kbd>→</kbd> | Retour / suivant |
| <kbd>Échap</kbd> | Fermer la fenêtre ou l'écran ouvert |

Les touches multimédia du clavier et les contrôles de Windows fonctionnent aussi.

<br>

## <img src="docs/icons/shield-check.svg" width="24" align="top"> Vos données

Tout reste sur votre ordinateur : bibliothèque, playlists, réglages et journal d'écoutes sont dans `%APPDATA%\K Media Player`. Vos fichiers de musique ne sont modifiés que si vous appliquez une correction de tags, et une sauvegarde est faite juste avant.

L'app ne contacte Internet que pour ce qui suit :

| Service | Quand | Ce qui est envoyé |
|---|---|---|
| MusicBrainz, Deezer | page d'un artiste, photos des artistes, correcteur, pochette du statut Discord | nom de l'artiste, titres de ses albums |
| MusicBrainz, Cover Art Archive | CD inséré | l'identifiant du disque (calculé à partir de la durée des pistes) |
| AccurateRip | import d'un CD | l'identifiant du disque, pour comparer la copie |
| Radio Browser, sites des radios | page Radios, recherche (si le menu Radios est affiché), écoute d'une radio | votre recherche ; le flux et le logo sont demandés à la radio elle-même |
| Apple Music, Cover Art Archive | correcteur de tags, pochettes | nom de l'artiste et de l'album |
| Last.fm | si vous connectez votre compte | les titres écoutés (scrobbling) |
| Discord | si Discord est ouvert sur l'ordinateur (désactivable) | le titre en cours, en local, à l'application Discord |
| GitHub | au lancement (désactivable) | rien : l'app lit la dernière version publiée |

Les informations des artistes sont gardées 30 jours en cache, pour ne pas les redemander à chaque visite.

<br>

## <img src="docs/icons/radio.svg" width="24" align="top"> Last.fm

Réglages → Last.fm : créez une clé API sur [last.fm/api/account/create](https://www.last.fm/api/account/create), collez la clé et le secret, puis connectez votre compte. Un titre est scrobblé après la moitié de sa durée ou 4 minutes d'écoute (titres de plus de 30 s). Sans réseau, les scrobbles attendent et partent plus tard.

<br>

## <img src="docs/icons/code-xml.svg" width="24" align="top"> Développer

```powershell
npm install
npm start
```

| Commande | Rôle |
|---|---|
| `npm run vendor` | prépare `vendor/` : compile le petit lecteur de CD (`native/cdda.cs`, avec le compilateur C# fourni par Windows) et télécharge cyanrip depuis sa release officielle (empreinte SHA-256 vérifiée) |
| `npm run dist` | crée l'installateur dans `dist/` (lance `npm run vendor` avant) |
| `npm run icons` | régénère les pictos utilisés (déclarés dans `scripts/build-icons.js`) |

Pour publier une version qui se diffuse par mise à jour automatique, joignez à la release GitHub les trois fichiers de `dist/` : l'installateur, son `.blockmap` et `latest.yml`.

Construit avec [Electron](https://www.electronjs.org), [music-metadata](https://github.com/borewit/music-metadata), [node-taglib-sharp](https://github.com/benrr101/node-taglib-sharp) et [electron-updater](https://www.electron.build/auto-update). Import des CD : [cyanrip](https://github.com/cyanreg/cyanrip) (LGPL-2.1, livré tel quel, voir `licenses/cyanrip.txt`) et [AccurateRip](http://www.accuraterip.com). Pictos [Lucide](https://lucide.dev). Données : [MusicBrainz](https://musicbrainz.org), [Cover Art Archive](https://coverartarchive.org), [Deezer](https://www.deezer.com), [Apple Music](https://music.apple.com), [Last.fm](https://www.last.fm).

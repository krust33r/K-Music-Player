// Interface language: French (source) or English.
// The French text is the key: t('Lecture') returns it as is in French, its English version
// otherwise (or the French text if a translation is missing). "{name}" placeholders are filled
// from the second argument. Chosen in the settings, remembered; first launch follows the system.
const KEY = 'kmp.lang';
export const LANGS = [['fr', 'Français'], ['en', 'English']];

let lang = (() => {
  try { const v = localStorage.getItem(KEY); if (v === 'fr' || v === 'en') return v; } catch {}
  return String(navigator.language || '').toLowerCase().startsWith('fr') ? 'fr' : 'en';
})();
document.documentElement.lang = lang;

export const getLang = () => lang;
export const locale = () => (lang === 'en' ? 'en-US' : 'fr-FR');
export function setLang(l) {
  if (l !== 'fr' && l !== 'en') return;
  lang = l;
  document.documentElement.lang = l;
  try { localStorage.setItem(KEY, l); } catch {}
}

export function t(fr, vars) {
  let s = lang === 'en' ? EN[fr] ?? fr : fr;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m));
  return s;
}
// many: French uses the plural from 2, English for everything but 1
export const isMany = (n) => (lang === 'en' ? n !== 1 : n > 1);

// static text of index.html: data-i18n (text), data-i18n-title (tooltip), data-i18n-placeholder
export function translateStatic(root = document, setTip) {
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => { el.placeholder = t(el.dataset.i18nPlaceholder); });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const text = t(el.dataset.i18nTitle);
    if (setTip) setTip(el, text); else el.title = text;
    el.setAttribute('aria-label', text);
  });
}

const EN = {
  // navigation, title bar, player
  'Albums': 'Albums', 'Artistes': 'Artists', 'Genres': 'Genres', 'Années': 'Years', 'Morceaux': 'Tracks',
  'Playlists': 'Playlists', 'Réglages': 'Settings', 'Rechercher': 'Search',
  'Page précédente (Alt+←)': 'Previous page (Alt+←)', 'Page suivante (Alt+→)': 'Next page (Alt+→)',
  'Effacer (Échap)': 'Clear (Esc)', 'Réduire': 'Minimize', 'Agrandir': 'Maximize', 'Plein écran (F11)': 'Full screen (F11)', 'Quitter le plein écran (F11)': 'Exit full screen (F11)', 'Restaurer': 'Restore', 'Fermer': 'Close',
  'Fermer (Échap)': 'Close (Esc)', 'En cours de lecture': 'Now playing', 'Aléatoire (S)': 'Shuffle (S)', 'Précédent': 'Previous',
  'Lecture (Espace)': 'Play (Space)', 'Pause (Espace)': 'Pause (Space)', 'Suivant': 'Next', 'Répéter (R)': 'Repeat (R)',
  'Liste de lecture (Q)': 'Queue (Q)', 'Muet (M)': 'Mute (M)', 'Muet': 'Muted', 'Cliquer pour fermer': 'Click to close',
  'Afficher la durée totale': 'Show total duration', 'Afficher le temps restant': 'Show time remaining',
  'Répétition désactivée': 'Repeat off', 'Répéter la file': 'Repeat queue', 'Répéter ce titre': 'Repeat track',
  'Lecture aléatoire': 'Shuffle', "Lecture dans l'ordre": 'Play in order', 'Lecture impossible : {title} ({codec})': 'Cannot play: {title} ({codec})',
  'Cliquer pour la statistique suivante': 'Click for the next figure',
  'Albums ': 'Albums', 'Album': 'Album', 'Titre': 'Title', 'Titres': 'Tracks', "Heures d'écoute": 'Hours of music',
  "Minutes d'écoute": 'Minutes of music', 'Stockage': 'Storage',
  'Analyse {done} / {total}': 'Scanning {done} / {total}', 'Recherche des fichiers…': 'Looking for files…',

  // units
  'j': 'd', 'o': 'B', 'Ko': 'KB', 'Mo': 'MB', 'Go': 'GB', 'To': 'TB',

  // plurals (used by plural())
  'album': 'album', 'albums': 'albums', 'titre': 'track', 'titres': 'tracks', 'artiste': 'artist',
  'titre ajouté': 'track added', 'titres ajoutés': 'tracks added', 'scrobble en attente': 'scrobble waiting', 'scrobbles en attente': 'scrobbles waiting',

  // sorting
  'Artiste': 'Artist', 'Année': 'Year', 'Ajout': 'Added', 'Genre': 'Genre', 'Nom': 'Name', 'Durée': 'Duration', 'Format': 'Format',
  "Inverser l'ordre": 'Reverse order', 'Sans date': 'No date', 'Sans genre': 'No genre',

  // pages
  'Votre musique,': 'Your music,', "rien d'autre.": 'nothing else.',
  "Choisissez le dossier qui contient votre bibliothèque. K lit les métadonnées de chaque fichier et organise tout par artiste, album, genre et année.":
    'Choose the folder that holds your library. K reads the metadata of every file and organises everything by artist, album, genre and year.',
  'Choisir un dossier': 'Choose a folder', 'Lire': 'Play', 'Aucun album daté dans la bibliothèque.': 'No dated album in the library.',
  'Années {d} ({n})': '{d}s ({n})', 'Années {d} : aucun album': '{d}s: no album', 'Aléatoire': 'Shuffle', 'Ajouter à une playlist': 'Add to a playlist',
  'Single': 'Single', 'EP': 'EP', 'Disque {n}': 'Disc {n}', 'Agrandir la pochette': 'Enlarge the cover', 'Lecture': 'Play', 'Dossier': 'Folder',
  'Corriger les tags et la pochette de cet album': 'Fix the tags and cover of this album', 'Corriger': 'Fix', 'Composition : {names}': 'Composed by: {names}',
  'Tout lire': 'Play all', 'Discographie': 'Discography', 'À propos': 'About', 'Auditeurs': 'Listeners', 'Écoutes': 'Plays',
  'Vos scrobbles': 'Your scrobbles', 'Artistes similaires': 'Similar artists', 'Source : ': 'Source: ',
  'Recherche': 'Search', 'Aucun résultat': 'No results',
  'Corriger les tags et la pochette': 'Fix the tags and cover', 'À suivre': 'Up next',
  "Afficher dans l'explorateur": 'Show in Explorer', 'Cliquer ou Échap pour fermer': 'Click or Esc to close',

  // now playing
  'Sans perte': 'Lossless', 'Compressé': 'Lossy', 'Résolution': 'Bit depth', 'Échantillonnage': 'Sample rate', 'Débit': 'Bitrate',
  'Piste': 'Track', 'Disque': 'Disc', 'Canaux': 'Channels', 'Édition': 'Release', 'Compositeur': 'Composer', 'Label': 'Label',
  'BPM': 'BPM', 'Tonalité': 'Key', 'Taille': 'Size', 'Mono': 'Mono', 'Stéréo': 'Stereo', '{n} canaux': '{n} channels',
  'Scrobblé sur Last.fm': 'Scrobbled to Last.fm', "Scrobble à {time} d'écoute": 'Scrobbles after {time} of listening',
  'Trop court pour être scrobblé': 'Too short to be scrobbled',

  // playlists
  'Nouvelle playlist': 'New playlist', 'Nouvelle playlist…': 'New playlist…', 'Renommer': 'Rename', 'Supprimer': 'Delete',
  'Confirmer la suppression': 'Confirm deletion', 'Playlist': 'Playlist', 'Retirer de la playlist': 'Remove from playlist',
  "Changer l'image": 'Change image', 'Choisir une image': 'Choose an image', 'Revenir à la mosaïque de pochettes': 'Back to the cover mosaic',
  "Aucune playlist pour l'instant. Créez-en une, puis ajoutez des titres avec le bouton {icon} au bout de chaque ligne, ou par clic droit sur un titre.":
    'No playlist yet. Create one, then add tracks with the {icon} button at the end of each row, or with a right click on a track.',
  'Cette playlist est vide. Ajoutez des titres avec le bouton {icon} au bout de chaque ligne (albums, morceaux, recherche), ou par clic droit sur un titre.':
    'This playlist is empty. Add tracks with the {icon} button at the end of each row (albums, tracks, search), or with a right click on a track.',
  '{count} à « {name} »': '{count} to “{name}”', 'Déjà dans « {name} »': 'Already in “{name}”', 'Renommer la playlist': 'Rename playlist',
  'Déjà dans cette playlist': 'Already in this playlist', 'Nom de la playlist': 'Playlist name', 'Créer et ajouter': 'Create and add', 'Créer': 'Create',
  'Playlist renommée : « {name} »': 'Playlist renamed: “{name}”', 'Playlist « {name} » créée': 'Playlist “{name}” created',
  'Retiré de « {name} »': 'Removed from “{name}”', 'Image impossible à importer : {error}': 'Cannot import the image: {error}',
  'Image de la playlist mise à jour': 'Playlist image updated', 'Mosaïque de pochettes rétablie': 'Cover mosaic restored',
  'Playlist « {name} » supprimée': 'Playlist “{name}” deleted',

  // settings
  'Apparence': 'Appearance',
  "Couleur d'accent de l'application : boutons, sélections, logo, sigle… En mode <b>Auto</b>, elle suit la pochette de l'album en cours d'écoute.":
    'Accent colour of the app: buttons, selections, logo, emblem… In <b>Auto</b> mode it follows the cover of the album playing.',
  'Auto : couleur de la pochette en cours': 'Auto: colour of the current cover', 'Couleur personnalisée': 'Custom colour',
  'pris sur la pochette en cours': 'taken from the current cover', 'Langue': 'Language', "Langue de l'interface.": 'Interface language.',
  'Bibliothèque': 'Library', 'Dossiers analysés. Les nouveaux fichiers et les tags modifiés sont détectés à chaque analyse.':
    'Scanned folders. New files and edited tags are picked up at every scan.',
  'Retirer': 'Remove', 'Ajouter un dossier': 'Add a folder', 'Réanalyser': 'Rescan', 'Bibliothèque à jour': 'Library up to date',
  'Créez une clé API sur {link} (le champ « Callback URL » peut rester vide), puis collez la clé et le secret ci-dessous.':
    'Create an API key at {link} (the “Callback URL” field can stay empty), then paste the key and the secret below.',
  'Clé API': 'API key', 'Secret partagé': 'Shared secret', 'Enregistrer': 'Save',
  "Autorisez K dans la page Last.fm qui vient de s'ouvrir dans votre navigateur, puis revenez ici.":
    'Allow K on the Last.fm page that just opened in your browser, then come back here.',
  "J'ai autorisé l'application": 'I allowed the app', 'Rouvrir la page': 'Open the page again',
  'Clé API enregistrée. Connectez votre compte pour activer le scrobbling.': 'API key saved. Connect your account to turn scrobbling on.',
  'Se connecter à Last.fm': 'Connect to Last.fm', 'Modifier les clés': 'Change the keys', 'Connecté en tant que': 'Connected as',
  "Affiche le morceau en cours dans votre statut Discord, avec sa pochette, tant que l'application Discord est ouverte sur cet ordinateur. Le statut disparaît à la pause.": 'Shows the track being played in your Discord status, with its cover, while the Discord app is open on this computer. The status goes away when paused.',
  'Afficher la musique en cours sur Discord': 'Show what I am listening to on Discord',
  'Scrobbler les morceaux écoutés': 'Scrobble the tracks I listen to', "{count} d'envoi.": '{count} to send.', 'Mon profil': 'My profile',
  'Déconnecter': 'Disconnect', "Scrobbling, « en cours d'écoute » et biographies d'artistes.": 'Scrobbling, “now playing” and artist biographies.',
  'Clé et secret requis': 'Key and secret required', 'Last.fm : {error}': 'Last.fm: {error}',
  "Autorisation non confirmée — validez d'abord sur Last.fm": 'Not authorised yet — confirm on Last.fm first',
  'Connecté à Last.fm : {user}': 'Connected to Last.fm: {user}',

  // queue, selection, history
  'Lire ensuite': 'Play next', 'Ajouter à la file': 'Add to queue', '{count} à la suite': '{count} up next',
  '{count} ajoutés à la file': '{count} added to the queue', 'À venir': 'Up next', 'Historique': 'History',
  "Rien d'écouté pour l'instant.": 'Nothing played yet.', 'Retirer de la file': 'Remove from queue',
  '{count} retirés de « {name} »': '{count} removed from “{name}”', 'Mini-lecteur (P)': 'Mini player (P)', 'Agrandir le lecteur': 'Back to the full player',

  // visualizers
  'Pochette': 'Cover', 'Topographie': 'Topography', 'Spectre circulaire': 'Circular spectrum', 'Spectrogramme': 'Spectrogram', 'Aurore': 'Aurora',
  'Tunnel': 'Tunnel', 'Fractale': 'Fractal', 'Nébuleuse': 'Nebula', 'Particules': 'Particles', 'Sphère': 'Sphere', 'Ondes': 'Waves',
  'Visualiseur précédent (↑)': 'Previous visualizer (↑)', 'Visualiseur suivant (↓)': 'Next visualizer (↓)',

  'Réduire les informations': 'Fewer details', 'Afficher toutes les informations': 'Show all details',

  // empty pages
  'Aucune date': 'No dates', 'Aucune playlist': 'No playlists', 'Playlist vide': 'Empty playlist',
  'Rien ne correspond à « {q} » parmi les artistes, albums, playlists, genres et titres.': 'Nothing matches “{q}” among artists, albums, playlists, genres and tracks.',

  // M3U
  'Importer': 'Import', 'Exporter': 'Export', 'Playlist exportée': 'Playlist exported', '{count} importés': '{count} imported',
  '{count} importés, {missing} introuvables dans la bibliothèque': '{count} imported, {missing} not found in the library',

  // placeholders written by the scanner
  'Artiste inconnu': 'Unknown artist', 'Album inconnu': 'Unknown album', 'Artistes divers': 'Various artists',

  // album fixer
  "Corriger l'album": 'Fix album', '{n} fichiers': '{n} files', "Une sauvegarde d'avant la dernière correction existe ({when}).":
    'A backup from before the last fix exists ({when}).',
  "Rien n'est modifié tant que vous n'avez pas validé.": 'Nothing changes until you apply.',
  'Recherche sur MusicBrainz, Apple Music et Deezer…': 'Searching MusicBrainz, Apple Music and Deezer…',
  '{source} indisponible : {error}': '{source} unavailable: {error}', 'Aucun résultat. Essayez une orthographe plus simple.': 'No results. Try a simpler spelling.',
  '{n} titres': '{n} tracks', '{n} titre': '{n} track', 'Même nombre de titres': 'Same number of tracks',
  'Chargement de « {title} » depuis {source}…': 'Loading “{title}” from {source}…', "Artiste de l'album": 'Album artist', 'vide': 'empty',
  'Identique': 'Same', 'Aucune correspondance': 'No match',
  'Durée locale {local} / proposée {remote} : édition peut-être différente': 'Local duration {local} / proposed {remote}: possibly a different edition',
  'Actuelle': 'Current', 'Fichier': 'File', 'Autres résultats': 'Other results', 'Pochette': 'Cover', 'Choisir un fichier…': 'Choose a file…',
  'Tout cocher': 'Tick all', 'Tout décocher': 'Untick all', '{n} champ': '{n} field', '{n} champs': '{n} fields', 'la pochette': 'the cover',
  ' et ': ' and ', '{what} sur {n} fichier. Une sauvegarde est faite avant l\'écriture.': '{what} in {n} file. A backup is made before writing.',
  '{what} sur {n} fichiers. Une sauvegarde est faite avant l\'écriture.': '{what} in {n} files. A backup is made before writing.',
  'Cochez ce que vous voulez corriger.': 'Tick what you want to fix.', 'Annuler': 'Cancel', 'Appliquer': 'Apply', 'Écriture…': 'Writing…',
  '{n} fichier(s) non modifié(s)': '{n} file(s) not modified', 'Album corrigé': 'Album fixed',
  "Restaurer les tags et la pochette tels qu'ils étaient avant la dernière correction de cet album ?": 'Restore the tags and cover as they were before the last fix of this album?',
  'Album restauré': 'Album restored',
  // enriched artist page
  "Radio": "Radio",
  "Cet artiste et les artistes similaires de votre bibliothèque, en aléatoire": "This artist and the similar artists of your library, shuffled",
  "Depuis {year}": "Since {year}",
  "Tout": "All",
  "Studio": "Studio",
  "Live": "Live",
  "Compilations": "Compilations",
  "Compilation": "Compilation",
  "dans votre bibliothèque": "in your library",
  "Possédés uniquement": "Owned only",
  "Aucune sortie de ce type dans votre bibliothèque.": "No release of this kind in your library.",
  "Pas dans votre bibliothèque · voir sur MusicBrainz": "Not in your library · see it on MusicBrainz",
  "Manquant": "Missing",
  "Site officiel": "Official website",
  "En bref": "At a glance",
  "Originaire de": "From",
  "Origine": "Origin",
  "Actif": "Active",
  "aujourd'hui": "today",
  "Labels": "Labels",
  "Album le plus écouté": "Most played album",
  "Dernière sortie": "Latest release",
  "Membres": "Members",
  "Chant": "Vocals",
  "Chœurs": "Backing vocals",
  "Guitare": "Guitar",
  "Guitare acoustique": "Acoustic guitar",
  "Basse": "Bass",
  "Contrebasse": "Double bass",
  "Batterie": "Drums",
  "Claviers": "Keyboards",
  "Synthétiseur": "Synthesizer",
  "Piano": "Piano",
  "Platines": "Turntables",
  "Percussions": "Percussion",
  "Saxophone": "Saxophone",
  "Trompette": "Trumpet",
  "Violon": "Violin",
  "Violoncelle": "Cello",
  "Programmation": "Programming",
  "Cornemuse": "Bagpipes",
  "Guitare rythmique": "Rhythm guitar",
  "Guitare solo": "Lead guitar",
  "Harmonica": "Harmonica",
  "Flûte": "Flute",
  "Repères : sorties des albums studio": "Marks: studio album releases",
  "Vos écoutes": "Your listening",
  "Vos statistiques d'écoute pour cet artiste apparaîtront ici au fil de vos écoutes.": "Your listening statistics for this artist will show up here as you listen.",
  "Écoute": "Play",
  "Temps d'écoute": "Listening time",
  "Dans vos artistes": "Among your artists",
  "écoute": "play",
  "écoutes": "plays",
  "Écoutes par mois": "Plays per month",
  "Première écoute le {first} · dernière le {last}": "First played on {first} · last on {last}",
  "Vos titres les plus écoutés": "Your most played tracks",
  "Dans votre bibliothèque": "In your library",
  "Découvrir": "Discover",
  // tag fixer: manual entry
  "Saisie manuelle": "Manual entry",
  "Corriger les tags vous-même, sans base de données": "Fix the tags yourself, without a database",
  "Pochette, album, artiste, année, genre, label et titres": "Cover, album, artist, year, genre, label and titles",
  "Manuel": "Manual",
  "Modifiez les champs voulus : chaque ligne modifiée est cochée.": "Edit the fields you want: each edited row gets ticked.",
  // tag fixer: track order
  "Corriger le numéro": "Fix the number",
  "Corriger le titre": "Fix the title",
  "Numéro actuel": "Current number",
  "Disque-piste, par exemple 2-07": "Disc-track, e.g. 2-07",
  "Numéro de piste": "Track number",
  "{n} pistes semblent dans le mauvais ordre : leur numéro est proposé à la correction.": "{n} tracks seem to be in the wrong order: their number is proposed for correction.",
  "{n} piste semble dans le mauvais ordre : son numéro est proposé à la correction.": "{n} track seems to be in the wrong order: its number is proposed for correction.",
  "{n} pistes sans numéro : il est proposé.": "{n} tracks without a number: one is proposed.",
  "{n} piste sans numéro : il est proposé.": "{n} track without a number: one is proposed.",
  "Ce résultat compte {remote} titres, votre album {local}.": "This result has {remote} tracks, your album {local}.",
  "Plusieurs durées ou titres ne correspondent pas : c'est peut-être une autre édition, essayez un autre résultat.": "Several durations or titles do not match: it may be another edition, try another result.",
  "N°": "No.",
  "Titre actuel → proposé": "Title current → proposed",
  // tag fixer: automatic correction
  "Correction automatique": "Automatic correction",
  "Choisit l’édition qui correspond à vos fichiers et combine le meilleur de chaque base": "Picks the edition that matches your files and combines the best of each database",
  "Un récapitulatif vous permet de tout vérifier avant d’appliquer": "A summary lets you check everything before applying",
  "Auto": "Auto",
  "Aucun résultat assez proche pour une correction automatique.": "No result close enough for an automatic correction.",
  "Analyse de {n} résultats… ({done}/{n})": "Analysing {n} results… ({done}/{n})",
  "Aucune édition ne correspond assez à vos fichiers : choisissez un résultat ou passez en saisie manuelle.": "No edition matches your files well enough: pick a result or use manual entry.",
  "Sûr": "Sure",
  "À vérifier": "To check",
  "Toutes vos pistes correspondent à cette édition.": "All your tracks match this edition.",
  "Une partie seulement de vos pistes correspond : vérifiez avant d’appliquer.": "Only some of your tracks match: check before applying.",
  "Titres et numéros : {s}": "Titles and numbers: {s}",
  "Année (sortie originale) : {s}": "Year (original release): {s}",
  "Genre : {s}": "Genre: {s}",
  "Label : {s}": "Label: {s}",
  "Pochette : {s} {w}×{w}": "Cover: {s} {w}×{w}",
  // automatic updates
  "Mises à jour": "Updates",
  "Version installée : {v}. Les nouvelles versions publiées sur GitHub sont proposées au lancement ; rien n’est installé sans votre accord.": "Installed version: {v}. New versions published on GitHub are offered at launch; nothing is installed without your consent.",
  "Vérifier les mises à jour au démarrage": "Check for updates at startup",
  "Vérifier maintenant": "Check now",
  "Mise à jour": "Update",
  "Version {v} disponible": "Version {v} available",
  "Mettre à jour": "Update",
  "Plus tard": "Later",
  "Téléchargement… {p} %": "Downloading… {p} %",
  "Vous pouvez continuer à écouter pendant ce temps.": "You can keep listening meanwhile.",
  "Version {v} prête": "Version {v} ready",
  "Mise à jour prête": "Update ready",
  "Elle s’installera au redémarrage de l’application, ou à sa prochaine fermeture.": "It will be installed when the app restarts, or the next time it is closed.",
  "Redémarrer et installer": "Restart and install",
  "Vous avez la dernière version.": "You have the latest version.",
  "Mise à jour impossible : {e}": "Update failed: {e}",
  "Les mises à jour ne concernent que la version installée.": "Updates only apply to the installed version.",
  // sort views
  "Autres genres": "Other genres",
  "Qualité": "Quality",
  "50 écoutes et plus": "50 plays or more",
  "10 à 49 écoutes": "10 to 49 plays",
  "1 à 9 écoutes": "1 to 9 plays",
  "Jamais écoutés": "Never played",
  "10 albums et plus": "10 albums or more",
  "5 à 9 albums": "5 to 9 albums",
  "2 à 4 albums": "2 to 4 albums",
  "1 album": "1 album",
  "100 titres et plus": "100 tracks or more",
  "50 à 99 titres": "50 to 99 tracks",
  "10 à 49 titres": "10 to 49 tracks",
  "Moins de 10 titres": "Under 10 tracks",
  "artistes": "artists",
  "Photos des artistes (Deezer)": "Artist photos (Deezer)",
  "Autres écritures": "Other scripts",
  "Aller à": "Go to", "Aller à un autre groupe": "Go to another group",
  // settings: interface
  "Interface": "Interface",
  "Menu": "Menu",
  "Tri des albums": "Album sorting",
  "Tri des artistes": "Artist sorting",
  "Tri des genres": "Genre sorting",
  "Choisissez ce qui est affiché. Les éléments masqués restent disponibles ici ; au moins un de chaque reste visible.": "Choose what is shown. Hidden items stay available here; at least one of each stays visible.",
  "Au moins une entrée du menu doit rester visible.": "At least one menu entry must stay visible.",
  "Au moins une option de tri doit rester visible.": "At least one sort option must stay visible.",
  "Taille": "Size", "Petite": "Small", "Normale": "Normal", "Grande": "Large",
  "CD audio": "Audio CD",
  "Aucun CD": "No CD",
  "Insérez un CD audio dans le lecteur : il apparaîtra ici.": "Insert an audio CD in the drive: it will show up here.",
  "CD inséré : {name}": "CD inserted: {name}",
  "Piste {n}": "Track {n}",
  "Changer la pochette": "Change the cover",
  "Recherche sur MusicBrainz…": "Looking up MusicBrainz…",
  "MusicBrainz injoignable": "MusicBrainz unreachable",
  "Disque inconnu de MusicBrainz": "Disc unknown to MusicBrainz",
  "Modifier": "Edit",
  "Éjecter": "Eject",
  "Modifier les informations": "Edit the details",
  "Importer le CD": "Import the CD",
  "Copie sécurisée avec cyanrip : chaque passage est relu jusqu’à obtenir une lecture identique, puis comparé à la base AccurateRip. Les tags et la pochette sont écrits, et l’album rejoint votre bibliothèque.": "Secure copy with cyanrip: every passage is read again until two reads match, then compared with the AccurateRip database. Tags and cover are written, and the album joins your library.",
  "Sans perte : identique au CD": "Lossless: identical to the CD",
  "Aucun dossier choisi": "No folder chosen",
  "Changer": "Change",
  "Nommage": "Naming",
  "Personnalisé": "Custom",
  "Champs : {artiste} {album} {année} {piste} {titre} {disque} {genre}. Un « / » crée un dossier.": "Fields: {artist} {album} {year} {track} {title} {disc} {genre}. A \"/\" makes a folder.",
  "Éjecter le CD à la fin": "Eject the CD when done",
  "Lancer l’import": "Start the import",
  "Préparation…": "Getting ready…",
  "Mesure du décalage du lecteur (une seule fois par modèle)…": "Measuring the drive offset (once per drive model)…",
  "Copie de la piste {n} sur {total}": "Copying track {n} of {total}",
  "Lecture du disque…": "Reading the disc…",
  "Écriture des tags et de la pochette…": "Writing tags and cover…",
  "Import terminé": "Import complete",
  "L’import a échoué": "The import failed",
  "Import annulé": "Import cancelled",
  "{n} titres importés.": "{n} tracks imported.",
  "{ok} sur {n} identiques à la base AccurateRip.": "{ok} of {n} match the AccurateRip database.",
  "Ce disque n’est pas dans la base AccurateRip : la copie a été relue mais ne peut pas être comparée.": "This disc is not in the AccurateRip database: the copy was double-checked but cannot be compared.",
  "Décalage du lecteur inconnu : il sera mesuré avec un disque présent dans AccurateRip.": "Drive offset unknown: it will be measured with a disc that AccurateRip knows.",
  "Voir l’album": "See the album",
  "Copié": "Copied",
  "En attente": "Waiting",
  "AccurateRip": "AccurateRip",
  "Non vérifié": "Not verified",
  "Import terminé : {name}": "Import complete: {name}",
  "Néon": "Neon",
  "Wiki-wiki ! Attrapez le disque pour scratcher.": "Wiki-wiki! Grab the record to scratch.",
  "Visualiseur secret débloqué : {name}": "Secret visualizer unlocked: {name}",
  "Lecteur par défaut": "Default player",
  "Ouvrez vos fichiers audio (MP3, FLAC, AAC, Ogg, Opus, WAV) avec K Music Player d’un double-clic. Windows demande de faire ce choix vous-même : le bouton ouvre la page des applications par défaut, où il suffit de cliquer sur « Définir par défaut ».": "Open your audio files (MP3, FLAC, AAC, Ogg, Opus, WAV) with K Music Player with a double-click. Windows asks you to make this choice yourself: the button opens the default apps page, where you just click “Set default”.",
  "Choisir K Music Player par défaut": "Make K Music Player the default",
  "Égaliseur": "Equalizer",
  "Égaliseur (E)": "Equalizer (E)",
  "Activer l’égaliseur": "Turn the equalizer on",
  "Passe-haut": "High-pass",
  "Plateau grave": "Low shelf",
  "Cloche": "Bell",
  "Plateau aigu": "High shelf",
  "Passe-bas": "Low-pass",
  "Plat": "Flat",
  "Basses": "Bass",
  "Aigus": "Treble",
  "Loudness": "Loudness",
  "Voix": "Vocals",
  "Chaleur": "Warm",
  "Fréquence": "Frequency",
  "Gain": "Gain",
  "Largeur (Q)": "Width (Q)",
  "Bande active": "Band on",
  "Préampli automatique (évite la saturation)": "Automatic preamp (prevents clipping)",
  "Préampli": "Preamp",
  "Réinitialiser": "Reset",
  "Activé": "On",
  "Désactivé": "Off",
  "Préampli auto": "Auto preamp",
  "Type": "Type",
  "Baisse le niveau d’autant que le plus fort boost : le son ne sature jamais": "Lowers the level by as much as the strongest boost: the sound never clips",
  "Type de la bande {n}": "Type of band {n}",
  "Radios": "Radios",
  "Pour vous": "For you",
  "Rock": "Rock",
  "Metal": "Metal",
  "Jazz": "Jazz",
  "Électro": "Electronic",
  "Hip-hop": "Hip-hop",
  "Classique": "Classical",
  "Lo-fi": "Lo-fi",
  "Info": "News",
  "Rechercher une radio…": "Search a radio…",
  "Chargement des radios…": "Loading radios…",
  "Vos favoris": "Your favourites",
  "Populaires : {country}": "Popular: {country}",
  "Tout voir": "See all",
  "Résultats pour « {q} »": "Results for “{q}”",
  "Aucune radio": "No radio",
  "Aucune radio ne correspond à « {q} ».": "No radio matches “{q}”.",
  "Radios indisponibles": "Radios unavailable",
  "Le répertoire Radio Browser ne répond pas. Vérifiez la connexion, puis réessayez.": "The Radio Browser directory does not answer. Check the connection, then try again.",
  "Réessayer": "Try again",
  "En direct": "Live",
  "Écouter": "Listen",
  "Ajouter aux favoris": "Add to favourites",
  "Retirer des favoris": "Remove from favourites",
  "Ajoutée aux favoris": "Added to favourites",
  "Retirée des favoris": "Removed from favourites",
  "La radio ne répond pas : {name}": "The radio does not answer: {name}",
  "Effacer": "Clear",
  "À l’antenne": "On air",
  "Diffusés avant": "Played before",
  "Titre en cours inconnu": "Current title unknown",
  "Scrobbler aussi les titres des radios (quand la radio les annonce)": "Also scrobble radio tracks (when the station names them)",
  "Recherche parmi les radios…": "Searching the radios…",
  "Rien ne correspond à « {q} » parmi les artistes, albums, playlists, genres, titres et radios.": "Nothing matches “{q}” among artists, albums, playlists, genres, tracks and radios.",
};

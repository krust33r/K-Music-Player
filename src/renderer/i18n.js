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
  'Effacer (Échap)': 'Clear (Esc)', 'Réduire': 'Minimize', 'Agrandir': 'Maximize', 'Restaurer': 'Restore', 'Fermer': 'Close',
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
};

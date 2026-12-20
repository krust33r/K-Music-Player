// How the app introduces itself to the online services it asks (MusicBrainz, Cover Art Archive,
// Deezer, Apple Music, Radio Browser…). MusicBrainz requires a name, a version and a way to reach
// the project, and answers 503 to requests without them: the project page is that contact.
const { version } = require('../package.json');

const UA = `KMusicPlayer/${version} ( https://github.com/krust33r/K-Music-Player )`;

module.exports = { UA };

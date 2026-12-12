const AUDIO_EXTENSIONS = new Set([
  'mp3',
  'm4a',
  'aac',
  'wav',
  'flac',
  'ogg',
  'oga',
  'opus',
]);

const VIDEO_EXTENSIONS = new Set([
  'mp4',
  'mov',
  'avi',
  'mkv',
  'wmv',
  'flv',
  'webm',
  'm4v',
  '3gp',
]);

const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'bmp',
  'webp',
  'svg',
  'heic',
  'heif',
]);

const DOCUMENT_EXTENSIONS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv', 'json', 'zip', 'rtf', 'odt', 'ods', 'odp']);
const DOCUMENT_MIME_PREFIXES = ['application/pdf', 'application/msword', 'application/vnd.openxmlformats', 'application/vnd.ms-', 'application/vnd.oasis', 'text/plain', 'text/markdown', 'text/csv', 'application/json', 'application/zip'];

const GENERIC_MIME_TYPES = new Set([
  '*/*',
  'application/octet-stream',
  'application/unknown',
  'binary/octet-stream',
]);

const MIME_TYPE_PATTERN = /^[!#$%&'*+\-.^_`|~0-9a-z]+\/[!#$%&'*+\-.^_`|~0-9a-z]+$/i;

const parseMime = (entry) => {
  if (!Object.prototype.hasOwnProperty.call(entry, 'mimeType')) {
    return { state: 'missing', value: '' };
  }

  if (typeof entry.mimeType !== 'string') {
    return { state: 'invalid', value: '' };
  }

  const raw = entry.mimeType.trim();
  if (!raw) return { state: 'missing', value: '' };

  const value = raw.split(';', 1)[0].trim().toLowerCase();
  if (!MIME_TYPE_PATTERN.test(value)) {
    return { state: 'invalid', value };
  }

  return {
    state: GENERIC_MIME_TYPES.has(value) ? 'generic' : 'specific',
    value,
  };
};

const extensionOf = (entry) => {
  const value = typeof entry?.fileName === 'string' && entry.fileName.trim()
    ? entry.fileName
    : entry?.path;
  if (typeof value !== 'string') return '';
  const withoutQuery = value.split(/[?#]/, 1)[0];
  const match = /\.([a-z0-9]+)$/i.exec(withoutQuery);
  return match ? match[1].toLowerCase() : '';
};

export function classifySharedFile(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return 'unsupported';
  if (typeof entry.path !== 'string' || !entry.path.trim()) return 'unsupported';

  const mimeResult = parseMime(entry);
  if (mimeResult.state === 'invalid') return 'unsupported';

  const mime = mimeResult.value;
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('image/')) return 'image';
  if (DOCUMENT_MIME_PREFIXES.some((p) => mime.startsWith(p))) return 'document';
  if (mimeResult.state === 'specific') return 'unsupported';

  const extension = extensionOf(entry);
  if (AUDIO_EXTENSIONS.has(extension)) return 'audio';
  if (VIDEO_EXTENSIONS.has(extension)) return 'video';
  if (IMAGE_EXTENSIONS.has(extension)) return 'image';
  if (DOCUMENT_EXTENSIONS.has(extension)) return 'document';
  return 'unsupported';
}

export function supportedAudioVideoFiles(entries) {
  if (!Array.isArray(entries)) return [];
  return entries.filter((entry) => {
    const kind = classifySharedFile(entry);
    return kind === 'audio' || kind === 'video';
  });
}

export function supportedDocumentFiles(entries) {
  return (Array.isArray(entries) ? entries : []).filter((e) => classifySharedFile(e) === 'document');
}

// Everything a Files FOLDER will take: documents, plus the photos and videos it
// already shows in its own grid. Audio is deliberately out — it belongs in the
// Music vault, which has its own import path (enqueueAudioShare), and filing an
// album track as a "document" would hide it from the player that should own it.
export function supportedFolderFiles(entries) {
  return (Array.isArray(entries) ? entries : []).filter((e) => {
    const kind = classifySharedFile(e);
    return kind === 'document' || kind === 'image' || kind === 'video';
  });
}

export function isHttpImportUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !!parsed.hostname;
  } catch {
    return false;
  }
}

/**
 * ── IS THIS LINK SOMETHING TO WATCH OR LISTEN TO? ──────────────────────
 *
 * Mark, 2026-12-11: "if it's just a link of some article or similar (NOT
 * STRICTLY a video or audio link) just simply save it on board as a note …
 * if it is a video ask if user wants to save as video or just audio."
 *
 * The sheet had no way to tell those apart. `isHttpImportUrl` only asks
 * whether a string is an http URL, so every link — an article, a recipe, a
 * shop page — was offered "Download" and "Audio", two answers to a question
 * it had not been asked. Collapsing the menu for "a link" without this would
 * have gone the other way and taken Audio away from a YouTube share, which is
 * the one case where the menu is the whole point.
 *
 * A HOST LIST, not a guess at the page. Nothing here can see what is behind a
 * URL without fetching it, and a fetch on the share sheet is a spinner in
 * front of somebody who is three taps into saving something. The hosts below
 * are the ones whose links are a video or a track by definition — the same
 * places the pond's downloader already knows how to resolve.
 *
 * Plus a direct file: a link ENDING in .mp4 or .mp3 is media whoever serves
 * it, and that is a fact about the URL rather than a guess about the site.
 *
 * Deliberately NOT here: x/twitter, facebook, reddit. Their links are
 * sometimes a video and far more often a post with text — and the cost of
 * being wrong is asymmetric. A media link mistaken for an article still saves
 * perfectly as a note with its preview; an article mistaken for a video puts
 * a menu in front of somebody who wanted one tap.
 *
 * ── Instagram is in, BY PATH ────────────────────────────────────────────
 *
 * Mark, 2026-12-12, sharing a reel: "why does send to turtle not ask first
 * if user wants to save it as video or audio or inbox??"
 *
 * It did not because instagram.com was on the excluded list above, for the
 * reason above — which was right when it was written and is half-right now.
 * What changed underneath it: the chooser grew a third answer ("Just the
 * link"), and it stopped finishing the share. So a menu in front of a text
 * post is no longer a wrong turn — it has a correct answer and the board
 * picker follows either way. The asymmetry that justified leaving the whole
 * host out is mostly spent.
 *
 * Mostly, not entirely: a profile link is still not media, and raising the
 * question over one would be the old mistake in a new place. So Instagram
 * is judged by its PATH, which says plainly which kind of link it is —
 * /reel/, /reels/, /tv/ and /p/ are a piece of media, /username is a
 * person. Same rule as the direct-file test: a fact about the URL rather
 * than a guess about the page.
 */
const MEDIA_HOSTS = [
  'youtube.com', 'youtu.be', 'music.youtube.com',
  'vimeo.com', 'dailymotion.com',
  'soundcloud.com', 'bandcamp.com', 'mixcloud.com',
  'tiktok.com', 'twitch.tv',
];

const MEDIA_PATH_RE = /\.(mp4|m4v|mov|webm|mkv|avi|mp3|m4a|aac|wav|flac|ogg|opus)(\?|#|$)/i;

/**
 * Hosts whose links are media only on certain paths. The host alone says
 * nothing; the first path segment says everything.
 *
 * Instagram: a reel, an IGTV video or a post is a piece of media. A bare
 * `/username` is a person, and asking "video or audio?" about a person is
 * the mistake this map exists to avoid.
 *
 * `/share/` is in because that is what the app's own share sheet hands out
 * now — an opaque link that redirects to the content. It is a SHARE of a
 * thing by construction, which is as much as can be known without
 * following it, and following it on this screen is a spinner in front of
 * somebody three taps into saving something.
 */
const MEDIA_PATHS_BY_HOST = {
  'instagram.com': /^\/(reel|reels|tv|p|share)\//i,
};

export function isMediaLink(value) {
  if (!isHttpImportUrl(value)) return false;
  let parsed;
  try { parsed = new URL(String(value).trim()); } catch { return false; }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  // `endsWith` on a dotted suffix, so `m.youtube.com` matches and
  // `notyoutube.com` does not.
  const known = MEDIA_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  if (known) return true;
  const byPath = Object.entries(MEDIA_PATHS_BY_HOST)
    .find(([h]) => host === h || host.endsWith(`.${h}`));
  if (byPath && byPath[1].test(parsed.pathname)) return true;
  return MEDIA_PATH_RE.test(parsed.pathname + parsed.search);
}

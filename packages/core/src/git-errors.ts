/**
 * Turns raw JGit / git2 / network exceptions into short, actionable messages
 * that are safe to show in the UI. Native Git libraries leak Java class names,
 * stack traces and transport internals; users should only see what went wrong
 * and what to try next.
 */

export type GitErrorContext =
  | 'clone'
  | 'connect'
  | 'fetch'
  | 'pull'
  | 'push'
  | 'commit'
  | 'branch'
  | 'generic';

const FALLBACKS: Record<GitErrorContext, string> = {
  clone:
    "Couldn't clone the repository. Check the URL and your internet connection, and make sure your access token can read the repository.",
  connect:
    "Couldn't connect this vault to the repository. Check the URL and your internet connection, and make sure your access token can read the repository.",
  fetch: "Couldn't fetch from GitHub. Check your internet connection and try again.",
  pull: "Couldn't pull the latest changes. Check your internet connection and try again.",
  push: "Couldn't push your changes. Check your internet connection and try again.",
  commit: "Couldn't save this change to Git. Try again.",
  branch: "Couldn't update the branch. Check the branch name and try again.",
  generic: "Git couldn't complete that action. Please try again.",
};

interface Rule {
  pattern: RegExp;
  message: string | ((raw: string, context: GitErrorContext) => string);
  contexts?: GitErrorContext[];
}

const AUTH_MESSAGE =
  'GitHub rejected the sign-in. Check that your access token is valid and hasn’t expired, and that it can access this repository (classic tokens need the “repo” scope).';
const AUTH_WRITE_MESSAGE =
  'GitHub rejected the sign-in or this token can’t push. Check that the token is valid, hasn’t expired and has write access (classic tokens need the “repo” scope; fine-grained tokens need Contents: Read and write).';
const REPO_NOT_FOUND_MESSAGE =
  'Repository not found, or the server isn’t sharing it. Check the URL is spelled correctly, and that your access token can access it (private repositories need a token with repo access).';
const READ_ONLY_MESSAGE =
  'This remote is read-only for md — or pushing isn’t enabled on it. You can pull notes from it, but pushing needs a repository you can write to (for example your own GitHub repository; for a local git daemon, start it with --enable=receive-pack).';

const RULES: Rule[] = [
  {
    pattern: /not a valid (?:url|uri)|invalid (?:repository )?(?:url|uri|remote)|unsupported (?:protocol|uri)|uri is not absolute|malformed|illegal character in (?:path|host)/i,
    message:
      'That doesn’t look like a valid repository URL. Copy the HTTPS URL from GitHub — it looks like https://github.com/you/notes.git.',
  },
  {
    // JGit reports a git daemon without receive-pack enabled as
    // `access denied or repository not exported`; for clone/fetch the same
    // phrase means the repo isn't served at all.
    pattern: /git-receive-pack|receive-pack.*(?:not permitted|not enabled)|service not enabled.*receive-pack|access denied or repository not exported|push not permitted|read-only remote|remote is read-only|read only remote/i,
    message: (_raw, context) =>
      context === 'push' || context === 'connect' ? READ_ONLY_MESSAGE : REPO_NOT_FOUND_MESSAGE,
  },
  {
    pattern: /not authorized|authentication (?:is required|failed|not supported)|could not read username|invalid username or password|bad credentials|unauthorized|\b401\b|\b403\b|permission denied|access denied|token (?:is )?(?:invalid|expired)/i,
    message: (_raw, context) =>
      context === 'push' || context === 'connect' ? AUTH_WRITE_MESSAGE : AUTH_MESSAGE,
  },
  {
    pattern: /cannot open git-upload-pack|git-upload-pack not permitted|service not enabled|repository not found|returned status code: 404|\b404\b|does not appear to be a git repository|no such repository/i,
    message: REPO_NOT_FOUND_MESSAGE,
  },
  {
    pattern: /unknownhost|unable to resolve host|no such host|name or service not known|could not resolve host|network is unreachable|connection refused|failed to connect|connect timed out|read timed out|timed out|unable to connect|no route to host|offline|broken pipe|connection reset|sslpeer|handshake/i,
    message:
      "Couldn't reach GitHub. Check your internet connection and that the repository URL is correct, then try again.",
  },
  {
    pattern: /remote does not have .* available for fetch|remote repository contains no branches|couldn't find remote ref|remote .* is empty|empty repository|no commits? (?:on|in) .*remote|no refs? found/i,
    message:
      'The remote repository has nothing to sync on this branch yet. Push from the device that has your notes first, or check that the branch exists on GitHub.',
  },
  {
    pattern: /non-fast-forward|\(rejected\)|\[rejected\]|fetch first|updates were rejected|failed to push some refs|not a simple fast-forward|cannot fast-forward|behind (?:its )?remote/i,
    message:
      'The remote has changes this device doesn’t have yet. Pull first, then commit and push again.',
  },
  {
    pattern: /no remote|remote .*origin.* not found|remote origin not found|no such remote|couldn't find remote ref/i,
    message:
      'This vault isn’t connected to a GitHub repository yet. Open Source control and connect a remote first.',
  },
  {
    pattern: /refalreadyexists|already exists|alreadyexist/i,
    message: (raw) => {
      const branch = raw.match(/refs\/heads\/([^\s,]+)/)?.[1];
      return branch && /branch/i.test(raw)
        ? `A branch named “${branch}” already exists. Choose another name.`
        : 'Something with that name already exists. Choose a different name.';
    },
  },
  {
    pattern: /invalid branch name/i,
    message: (raw) => {
      const name = raw.match(/invalid branch name:\s*([^\n]+)/i)?.[1]?.trim();
      return `${name ? `“${name}” isn’t a valid branch name` : 'That isn’t a valid branch name'}. Use letters, numbers, dashes, underscores or slashes — no spaces.`;
    },
  },
  {
    pattern: /invalid tag name/i,
    message: 'That isn’t a valid tag name. Avoid spaces and characters like ~ ^ : ? * [ \\.',
  },
  {
    pattern: /target folder is not empty|folder is not empty|destination .*exists|file exists|directory not empty|not empty/i,
    message:
      'A vault with that name already exists on this device. Go back and choose a different vault name.',
  },
  {
    pattern: /cannot lock ref|lockfail|could not lock|another git process|index\.lock/i,
    message: 'Another Git action is still running. Wait a moment and try again.',
  },
  {
    pattern: /checkout conflict|would be overwritten|local changes .* overwritten|uncommitted changes/i,
    message:
      'You have uncommitted changes that block this Git action. Commit them first, then try again.',
  },
  {
    pattern: /ref head cannot be resolved|norefexception|no refs?|unborn|head.*not.*resolve/i,
    message: 'This vault has no commits yet. Save a note, then try again.',
  },
];

/** Removes JGit/Java exception class prefixes and stack lines from raw text. */
function cleanRaw(raw: string): string | null {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^at\s+[\w.$]+\(/.test(line) && !/^\.\.\.\s+\d+\s+more/.test(line));
  if (lines.length === 0) return null;

  let text = lines[0]!.replace(/^Caused by:\s*/i, '');
  // Strip `org.eclipse.jgit.api.errors.TransportException: ` style prefixes.
  text = text
    .replace(/^(?:[a-z][\w$]*\.)+[A-Z][\w$]*(?:Exception|Error)(?::\s*)?/g, '')
    .replace(/^(?:Exception|Error):\s*/i, '')
    .trim();

  if (!text || !/[A-Za-z]{2,}/.test(text)) return null;
  if (/^(?:[a-z]+\.)+[a-z]/i.test(text)) return null;
  if (/(?:Exception|Error)\b/.test(text)) return null;
  // Long enough to pass through our own multi-sentence friendly messages if a
  // caller maps an error twice, short enough to reject most native dumps.
  if (text.length > 400) return null;
  return text;
}

export function rawErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error ?? '');
}

/**
 * Maps an error thrown by any Git host implementation to a user-facing message.
 * Non-Git errors (plain `Error`s with readable text) pass through cleaned.
 */
export function friendlyGitError(error: unknown, context: GitErrorContext = 'generic'): string {
  const raw = rawErrorMessage(error);
  if (!raw) return FALLBACKS[context];

  for (const rule of RULES) {
    if (rule.contexts && !rule.contexts.includes(context)) continue;
    if (rule.pattern.test(raw)) {
      return typeof rule.message === 'function' ? rule.message(raw, context) : rule.message;
    }
  }

  // Errors we raise ourselves (e.g. "Enter a repository URL first.") are
  // already user-facing; leave them intact unless they look native/technical.
  const detail = cleanRaw(raw);
  if (detail) return detail;
  return FALLBACKS[context];
}

/* Deploy dist/ to the separate CDN GitHub repo and print the jsDelivr URL.

   Credentials come from the gitignored .env.deploy file (or the environment):
     CDN_GITHUB_USERNAME=...
     CDN_GITHUB_REPO=...
     CDN_GITHUB_TOKEN=...

   dist/ is forced into a fresh one-commit git repo with generic bot metadata so
   the main GitHub account never appears in the CDN repo's author or committer.
   The push updates main and force-moves the latest tag to the same commit. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { randomInt } from 'node:crypto';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const ALPHANUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function loadEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[m[1]] = value;
  }
  return out;
}

function randomCacheBuster(length = 10) {
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHANUM[randomInt(ALPHANUM.length)];
  return out;
}

const env = { ...loadEnvFile(path.join(ROOT, '.env.deploy')), ...process.env };
const username = env.CDN_GITHUB_USERNAME;
const repo = env.CDN_GITHUB_REPO;
const token = env.CDN_GITHUB_TOKEN;

if (!username || !repo || !token) {
  console.error('Missing CDN_GITHUB_USERNAME, CDN_GITHUB_REPO or CDN_GITHUB_TOKEN in .env.deploy.');
  process.exit(1);
}
if (!fs.existsSync(path.join(DIST, 'index.svg'))) {
  console.error('dist/index.svg is missing. Run npm run deploy:svg (which builds first).');
  process.exit(1);
}

const botEnv = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'CDN Bot',
  GIT_AUTHOR_EMAIL: 'bot@users.noreply.github.com',
  GIT_COMMITTER_NAME: 'CDN Bot',
  GIT_COMMITTER_EMAIL: 'bot@users.noreply.github.com',
};

function git(args, options = {}) {
  return execFileSync('git', args, {
    cwd: DIST,
    encoding: 'utf8',
    env: botEnv,
    stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    maxBuffer: 16 * 1024 * 1024,
  });
}

function cleanError(err) {
  const encoded = encodeURIComponent(token);
  let text = String((err && (err.stderr || err.message)) || err || 'git failed');
  text = text.split(token).join('***').split(encoded).join('***');
  return text.trim();
}

try {
  fs.rmSync(path.join(DIST, '.git'), { recursive: true, force: true });
  git(['init', '-b', 'main']);
  git(['config', 'user.name', 'CDN Bot']);
  git(['config', 'user.email', 'bot@users.noreply.github.com']);
  git(['config', 'commit.gpgsign', 'false']);
  git(['config', 'tag.gpgsign', 'false']);
  git(['config', 'core.autocrlf', 'false']);
  git(['add', '-A']);
  git(['commit', '-m', 'Deploy Copper SVG build']);
  const commit = git(['rev-parse', 'HEAD']).trim();

  const remote = `https://${encodeURIComponent(username)}:${encodeURIComponent(token)}@github.com/${username}/${repo}.git`;
  let pushError = null;
  git(['remote', 'add', 'origin', remote]);
  try {
    console.log('Pushing dist/ to github.com/' + username + '/' + repo + ' (main + latest)…');
    git(['push', '--force', 'origin', 'HEAD:refs/heads/main']);
    git(['tag', '-f', 'latest']);
    git(['push', '--force', 'origin', 'refs/tags/latest']);
  } catch (err) {
    pushError = err;
  } finally {
    try { git(['remote', 'remove', 'origin']); } catch (err) {}
  }
  if (pushError) {
    console.error('Push failed: ' + cleanError(pushError));
    process.exit(1);
  }

  const h = randomCacheBuster(10);
  const url = `https://cdn.jsdelivr.net/gh/${username}/${repo}@latest/index.svg?h=${h}`;
  console.log('Deployed commit ' + commit);
  console.log(url);
} catch (err) {
  console.error('Deploy failed: ' + cleanError(err));
  process.exit(1);
}

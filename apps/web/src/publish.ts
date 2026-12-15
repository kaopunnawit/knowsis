import { strToU8, zipSync } from 'fflate';
import { reactive, shallowRef, watch } from 'vue';
import { base64 } from './files.ts';

// A fine-grained GitHub token, saved in this browser only and sent only to api.github.com.
export const publishing = reactive({ token: localStorage.getItem('synapse.github') ?? '' });
watch(() => publishing.token, (token) => (token ? localStorage.setItem('synapse.github', token) : localStorage.removeItem('synapse.github')));

/** Where to make a token: fine-grained, all repositories, Administration, Contents and Pages read and write. */
export const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';

/** One file of a site: text, or bytes for a file that is not text (a PDF, an image). */
export interface SiteFile {
  path: string;
  content: string | Uint8Array;
}

const bytes = ({ content }: SiteFile) => (typeof content === 'string' ? strToU8(content) : content);

/** The hash GitHub gives a file's content (a git blob), so a file it already holds unchanged is not saved again. */
async function blobSha(data: Uint8Array): Promise<string> {
  const head = strToU8(`blob ${data.length}\0`);
  const blob = new Uint8Array(head.length + data.length);
  blob.set(head);
  blob.set(data, head.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', blob))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function github(token: string, method: string, path: string, body?: unknown): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`https://api.github.com${path}`, {
      method,
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error('Could not reach GitHub. Check your internet connection and try again.');
  }
  if (response.status === 401) throw new Error('GitHub did not accept this token. Make a new fine-grained token and save it in AI connections.');
  if (response.status === 429 || response.status === 403) {
    const { message } = (await response.clone().json().catch(() => ({}))) as { message?: string };
    if (response.status === 429 || /rate limit/i.test(message ?? '')) {
      throw new Error('GitHub asked Knowsis to slow down after many files in a row. Wait a few minutes, then publish again.');
    }
  }
  if (response.status === 403) {
    throw new Error('This token may not do that. Give it Administration, Contents and Pages (read and write) on all repositories.');
  }
  return response;
}

/** The token owner's GitHub login, which also proves the token works. */
export async function githubLogin(token: string): Promise<string> {
  const response = await github(token, 'GET', '/user');
  if (!response.ok) throw new Error(`GitHub answered ${response.status}.`);
  return ((await response.json()) as { login: string }).login;
}

/** The address GitHub Pages serves a file of a repository at. */
export const pagesUrl = (owner: string, repo: string, path: string) => `https://${owner.toLowerCase()}.github.io/${repo}/${path}`;

/** The page a publish just put up, a new object each time, so the publish dialog can offer to share it. */
export const justPublished = shallowRef<{ page: string }>();


/**
 * Makes the public repository when it is missing, saves each file (replacing an earlier version), turns on GitHub Pages
 * and waits for the site to build. Resolves 'building' when Pages is still at work after three minutes.
 */
export async function publishToPages(
  token: string,
  site: { owner: string; repo: string; description: string; files: SiteFile[] },
  onStep: (text: string) => void,
): Promise<'built' | 'building'> {
  const { owner, repo, description, files } = site;
  const at = `/repos/${owner}/${repo}`;
  // A site with an index.html opens at its root; a lone handout page opens at its own file.
  const finish = (status: 'built' | 'building') => {
    const start = files.some((f) => f.path === 'index.html') ? '' : (files.find((f) => f.path.endsWith('.html'))?.path ?? '');
    justPublished.value = { page: pagesUrl(owner, repo, start) };
    return status;
  };
  onStep('Checking the repository…');
  let found = await github(token, 'GET', at);
  if (found.status === 404) {
    onStep('Creating the repository…');
    found = await github(token, 'POST', '/user/repos', { name: repo, description, private: false, auto_init: true });
    if (found.status === 422) throw new Error(`GitHub will not use the name ${repo}. Pick another name.`);
  }
  if (!found.ok) throw new Error(`GitHub could not open ${owner}/${repo} (${found.status}).`);
  const { default_branch: branch } = (await found.json()) as { default_branch: string };
  for (const file of files) {
    onStep(`Saving ${file.path}…`);
    const encoded = file.path.split('/').map(encodeURIComponent).join('/');
    const earlier = await github(token, 'GET', `${at}/contents/${encoded}?ref=${branch}`);
    const sha = earlier.ok ? ((await earlier.json()) as { sha: string }).sha : undefined;
    if (sha && sha === (await blobSha(bytes(file)))) continue;
    const saved = await github(token, 'PUT', `${at}/contents/${encoded}`, {
      message: `Publish ${file.path}`,
      content: base64(bytes(file)),
      branch,
      ...(sha ? { sha } : {}),
    });
    if (!saved.ok) throw new Error(`GitHub could not save ${file.path} (${saved.status}).`);
  }
  onStep('Turning on GitHub Pages…');
  // 409 means Pages is already on, as it is when a second handout joins the block's repository.
  const pages = await github(token, 'POST', `${at}/pages`, { source: { branch, path: '/' } });
  if (!pages.ok && pages.status !== 409) throw new Error(`GitHub could not turn on Pages (${pages.status}).`);
  onStep('Waiting for GitHub Pages to build…');
  for (let i = 0; i < 60; i++) {
    const build = await github(token, 'GET', `${at}/pages/builds/latest`);
    const status = build.ok ? ((await build.json()) as { status: string }).status : 'building';
    if (status === 'built') return finish('built');
    if (status === 'errored') throw new Error('GitHub Pages could not build the site. The repository’s Actions tab says why.');
    await new Promise((done) => setTimeout(done, 3000));
  }
  return finish('building');
}

const NOTES = {
  handout: "The handout shows the lecturer's slides. Publish it only with permission.",
  deck: "The deck shows the lecturers' slides. Publish it only with permission.",
  case: 'This case presentation was made from your course files. Publish it only with permission, and never add personal details to the repository.',
  site: `This site is exactly as you wrote it. Knowsis did not fact-check it, so check any medical content yourself before you share it.

To try it on your computer first, unzip it, run \`python3 -m http.server\` in the folder and open http://localhost:8000. Double-clicking index.html does not work, because a browser will not let a page opened from a file load its libraries.`,
};

/** The same files as one ZIP, with the steps to put them on GitHub Pages by hand. */
export function siteZip(files: SiteFile[], kind: keyof typeof NOTES): Uint8Array {
  const start = files.find((f) => f.path === 'index.html') ?? files[0];
  const readme = `# Put this ${kind} on GitHub Pages

1. On github.com, make a new public repository.
2. Choose Add file, then Upload files, and upload ${files.length > 12 ? 'every file and folder in this ZIP except README.md (GitHub takes 100 files at a time, so upload a folder at a time)' : new Intl.ListFormat('en').format(files.map((f) => f.path))}.${files.some((f) => f.path.includes('/')) ? ' Keep each file in its folder.' : ''}
3. In Settings, open Pages. Under Build and deployment, choose Deploy from a branch, then main and / (root), and Save.
4. After a minute, open https://<your GitHub name>.github.io/<repository>/${start?.path ?? ''}.

${NOTES[kind]}
`;
  return zipSync(Object.fromEntries([...files, { path: 'README.md', content: readme }].map((f) => [f.path, bytes(f)])));
}

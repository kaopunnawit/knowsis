<script setup lang="ts">
import {
  CHECK_VERSION,
  MODELS,
  type ModelChoice,
  PRESETS,
  PROVIDERS,
  type ProviderId,
  SAME_FAMILY_WARNING,
  UNKNOWN_FAMILY_WARNING,
  describeChoice,
  findModel,
  inputsOf,
  verifierFamily,
} from '@knowsis/ai';
import type { Role } from '@knowsis/core';
import { computed, reactive, ref, watch } from 'vue';
import LocalReport from '../components/LocalReport.vue';
import { AUTOMATIC, ai, asking, automatic, automaticRunsOn, choosePreset, preset, roles } from '../ai.ts';
import { APP_DOWNLOAD } from '../app-download.ts';
import { CHATGPT_WAY, plan, readPlan, signInPlan, signOutPlan, unplacedNote } from '../chatgpt.ts';
import { REACH, local, oldApp } from '../companion.ts';
import { CAVEAT, KEY_ROWS, type KeyProvider, checkModels, connected, drafts, editing, found, remove, report, save, saveLocal, setup, status, test, tests } from '../connections.ts';
import { judge, judging, signIn, signOut } from '../judge.ts';
import { PROFILES, profileId } from '../profiles.ts';
import { TOKEN_URL, githubLogin, publishing } from '../publish.ts';

const ROLE_ROWS: Array<{ role: Role; label: string; does: string }> = [
  { role: 'planner', label: 'Planner', does: 'Reads the whole deck and plans the topics' },
  { role: 'writer', label: 'Writer', does: 'Writes the cited content' },
  { role: 'verifier', label: 'Verifier', does: 'Checks every claim blind, against its cited slide' },
  { role: 'transcriber', label: 'Transcriber', does: 'Thai speech with English terms' },
  { role: 'vision', label: 'Vision', does: 'Reads printed slide numbers and crops figures' },
  { role: 'coder', label: 'Coder', does: 'Builds Playground apps' },
  { role: 'fast', label: 'Fast', does: 'Titles and small formatting jobs' },
];

// One answer for ADR 0004, whether Automatic, a Preset or a pick of the person's own filled the writer and verifier.
const family = computed(() => verifierFamily(roles.value));
const PICKERS = [AUTOMATIC, ...PRESETS];
const customised = computed(() => Object.keys(ai.choices.overrides).length);

const value = (c: ModelChoice) => `${c.provider}|${c.model}`;

// Every catalogued model, plus any model a local server reported and the models the ChatGPT plan listed, grouped by provider.
const groups = computed(() => {
  const listed = ai.choices.localModels
    .filter((id) => !MODELS.some((m) => m.provider === 'local' && m.id === id))
    .map((id) => ({ provider: 'local' as const, id, label: id }));
  const onPlan = ai.choices.planModels.map((id) => ({ provider: 'chatgpt' as const, id, label: findModel({ provider: 'chatgpt', model: id })?.label ?? id }));
  const all = [...MODELS, ...listed, ...onPlan];
  return Object.entries(PROVIDERS).map(([provider, name]) => ({
    provider,
    label: connected(provider) || provider === 'companion' ? name : `${name} (not connected)`,
    models: all.filter((m) => m.provider === provider),
  }));
});

function pick(role: Role, encoded: string) {
  const [provider, ...rest] = encoded.split('|');
  const model = rest.join('|');
  const fromPreset = preset.value.roles[role];
  const choice: ModelChoice =
    fromPreset && fromPreset.provider === provider && fromPreset.model === model ? fromPreset : ({ provider, model } as ModelChoice);
  const { [role]: _drop, ...others } = ai.choices.overrides;
  ai.choices.overrides = choice === fromPreset ? others : { ...others, [role]: choice };
}

function masked(provider: KeyProvider) {
  const connection = ai.connections[provider];
  return `····${connection && 'apiKey' in connection ? connection.apiKey.slice(-4) : ''}`;
}

const github = reactive<{ state: 'testing' | 'ok' | 'bad' | undefined; message: string | undefined }>({ state: undefined, message: undefined });
async function testGithub() {
  github.state = 'testing';
  try {
    github.message = `Signed in as ${await githubLogin(publishing.token)}`;
    github.state = 'ok';
  } catch (error) {
    github.message = error instanceof Error ? error.message : String(error);
    github.state = 'bad';
  }
}
async function saveGithub() {
  const token = (drafts.github ?? '').trim();
  if (!token) return;
  publishing.token = token;
  drafts.github = '';
  editing.value = null;
  await testGithub();
}
function removeGithub() {
  publishing.token = '';
  github.state = undefined;
  github.message = undefined;
}
const githubStatus = computed(() =>
  github.state === 'testing'
    ? { cls: 'tag', text: 'Testing…' }
    : github.state === 'ok'
      ? { cls: 'v v-ok', text: 'Connected' }
      : github.state === 'bad'
        ? { cls: 'v v-bad', text: 'Not working' }
        : { cls: 'tag', text: publishing.token ? 'Saved, not tested' : 'Not connected' },
);

// The ChatGPT sign-in is the Companion's, so the row has something to ask only once a Companion answers.
watch(() => local.version, (version) => version && void readPlan().catch(() => undefined), { immediate: true });
// What the plan's model check found says why a Role is empty better than the general note does.
const planNote = computed(() => plan.note ?? (found.chatgpt ? undefined : unplacedNote(roles.value)));
/** The plan lists a model Knowsis does not know, so the card offers to check its models (again). */
const planUnknown = computed(() => plan.usable && ai.choices.planModels.some((model) => !findModel({ provider: 'chatgpt', model })));
/** "Checked by Knowsis on 15 Dec", on the person's own day, for a model only its check vouches for: the catalog's are not checked. */
function checkedOn(choice: ModelChoice | undefined): string | undefined {
  const check = choice && !findModel(choice) ? ai.choices.checks[`${choice.provider}:${choice.model}`] : undefined;
  if (check?.v !== CHECK_VERSION || check.reads === 'nothing') return undefined;
  return `Checked by Knowsis on ${new Date(check.on).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}${check.reads === 'text' ? ': text only' : ''}`;
}
/** A model picked by hand on a plan or server that the catalog does not know and no check has seen write: its Role offers to check it. */
function unchecked(role: Role) {
  const choice = roles.value[role];
  // A check never makes a model a transcriber, so that Role is not offered one.
  return role !== 'transcriber' && choice && (choice.provider === 'chatgpt' || choice.provider === 'local') && !findModel(choice) && !inputsOf(choice, ai.choices.checks) ? { ...choice, provider: choice.provider } : undefined;
}
/** The plan or server whose model a Role's Check this model asked, so the table says what it found. */
const checkedHere = ref<'chatgpt' | 'local'>();
function checkPick(role: Role) {
  const choice = unchecked(role);
  if (!choice) return;
  checkedHere.value = choice.provider;
  void checkModels(choice.provider, true, [choice.model]);
}
const planStatus = computed(() =>
  !local.version
    ? { cls: 'tag', text: 'Not connected' }
    : plan.state === 'waiting'
      ? { cls: 'tag', text: 'Waiting for sign-in…' }
      : plan.state === 'out'
        ? { cls: 'tag', text: 'Not connected' }
        : plan.usable ? { cls: 'v v-ok', text: 'Connected' } : { cls: 'v v-bad', text: 'No plan usage' },
);

// The row's words when no App answers: what the browser said, when it stands in the way (#61), else how to get the App.
const NO_APP = computed(() => (local.reach ? REACH[local.reach] : `The Knowsis App is not running on this computer. ${APP_DOWNLOAD.words}, then reload this page. ${APP_DOWNLOAD.firstRun}`));

// The App is to be got, or got again: none answers, or the one that does is too old for the plan (companion.ts). Signing in waits for one that is not.
const getApp = computed(() => local.checked && !local.reach && (!local.version || !!oldApp.value));
const canSignIn = computed(() => !!local.version && !oldApp.value);

// Advanced starts closed for a person with only the ChatGPT plan, or nothing. It opens, and never closes by itself, once
// something in it is the person's own or needs them: a key or a local server, a Preset or a changed Role, or the note that
// points at the Roles table. The other notes (signing in, no plan usage, an App that did not answer) are the card's to say.
const own = computed(() => Object.entries(ai.connections).some(([provider, c]) => c && provider !== 'chatgpt') || ai.choices.preset !== AUTOMATIC.id || customised.value > 0 || !!unplacedNote(roles.value));
const advanced = ref(false);
watch(own, (now) => now && (advanced.value = true), { immediate: true });

// The Roles table's inset says the same sentence, so it is said above Advanced only while Advanced is closed and the inset is out of sight.
// ADR 0004: the warning shows whenever the check is not known to be from another family, in words that say which.
const familyWarning = computed(() => (family.value === 'same' ? SAME_FAMILY_WARNING : family.value === 'unknown' && roles.value.writer && roles.value.verifier ? UNKNOWN_FAMILY_WARNING : undefined));
const weaker = computed(() => !!familyWarning.value && !advanced.value);

// The question of how to connect an AI (#399) is App.vue's, which also asks it on arrival and for ?connect (#411).
const ask = () => (asking.value = true);
</script>

<template>
  <header class="head">
    <div>
      <p class="crumbs"><span>Settings</span></p>
      <h1>AI connections</h1>
      <p class="lede">
        Connect an AI so Knowsis can make material for you. Most people sign in with the ChatGPT plan they already pay
        for. API keys and models on your computer are under Advanced.
      </p>
    </div>
    <button v-if="!judging" class="btn" type="button" @click="ask">Choose how to connect</button>
  </header>

  <section v-if="judge.state === 'signed-out' || judging" class="section" aria-labelledby="judge-h">
    <div class="section-h">
      <h2 id="judge-h">Judge access</h2>
      <span class="muted">For pitch judges</span>
    </div>
    <div class="sheet rows">
      <div class="row">
        <div class="what">
          <template v-if="judging">
            <b>Judge mode: AI runs on Knowsis’s account</b>
            <span class="meta">
              Every Role uses the Balanced Preset, through Knowsis’s server to Anthropic and Google. Your own keys stay
              saved on this device for when you sign out.
            </span>
          </template>
          <template v-else>
            <b>Have a judge code?</b>
            <span class="meta">Enter it to try Knowsis on its own account, with no keys of your own.</span>
            <form class="key-form" @submit.prevent="signIn(drafts.judge ?? ''), (drafts.judge = '')">
              <label class="sr" for="judge-code">Judge code</label>
              <input id="judge-code" v-model="drafts.judge" class="select" type="password" autocomplete="off" spellcheck="false" placeholder="Judge code" />
              <button class="btn" type="submit">Sign in</button>
            </form>
            <span v-if="judge.message" class="meta" role="status">{{ judge.message }}</span>
          </template>
        </div>
        <template v-if="judging">
          <span class="v v-ok">Signed in</span>
          <button class="btn" type="button" @click="signOut">Sign out</button>
        </template>
      </div>
    </div>
  </section>

  <section class="sheet rows recommended chatgpt" aria-labelledby="chatgpt-h">
    <div class="row">
      <div class="what">
        <h2><span id="chatgpt-h">{{ CHATGPT_WAY.name }}</span> <span class="tag recommended">Recommended</span></h2>
        <p>{{ CHATGPT_WAY.who }}</p>
        <span v-if="plan.state === 'in'" class="meta">Signed in as {{ plan.email ?? 'your ChatGPT account' }}</span>
        <span v-if="planNote" class="meta" role="status">{{ planNote }}</span>
        <span v-if="found.chatgpt" class="meta" role="status">{{ found.chatgpt.said }}</span>
        <p v-if="local.checked && !local.version">{{ NO_APP }}</p>
        <p v-else-if="oldApp">{{ oldApp }}</p>
        <template v-if="getApp && APP_DOWNLOAD.steps.length">
          <b>{{ APP_DOWNLOAD.stepsTitle }}</b>
          <ol class="first-run"><li v-for="step in APP_DOWNLOAD.steps" :key="step">{{ step }}</li></ol>
        </template>
      </div>
      <span :class="planStatus.cls">{{ planStatus.text }}</span>
      <a v-if="getApp" class="btn btn-primary" :href="APP_DOWNLOAD.href">{{ APP_DOWNLOAD.button }}</a>
      <button v-if="planUnknown" class="btn" type="button" :disabled="found.chatgpt?.busy" @click="checkModels('chatgpt', true)">Check models</button>
      <button v-if="plan.state === 'in'" class="btn" type="button" aria-label="Sign out of ChatGPT" @click="signOutPlan">Sign out</button>
      <button v-else class="btn" :class="{ 'btn-primary': canSignIn }" type="button" :disabled="!canSignIn || plan.state === 'waiting'" @click="signInPlan">Continue with ChatGPT</button>
    </div>
  </section>

  <section class="section" aria-labelledby="profile-h">
    <div class="section-h">
      <h2 id="profile-h">Specialty profile</h2>
      <span class="muted">Sets the subject colours, exam labels and Hook source of new handouts.</span>
    </div>
    <select v-model="profileId" class="select" aria-label="Specialty profile">
      <option v-for="p in PROFILES" :key="p.id" :value="p.id">{{ p.name }}</option>
    </select>
  </section>

  <p v-if="weaker" class="muted small">{{ familyWarning }}</p>

  <details class="advanced sheet" :open="advanced" @toggle="advanced = ($event.target as HTMLDetailsElement).open">
  <summary>Advanced: API keys, local models, Presets and Roles</summary>
  <div class="advanced-body">
  <section class="section" aria-labelledby="preset-h">
    <div class="section-h">
      <h2 id="preset-h">Preset</h2>
      <span class="muted">{{ customised ? `${customised} role${customised > 1 ? 's' : ''} changed from ${preset.name}` : preset.use }}</span>
    </div>
    <div class="seg" role="group" aria-label="Preset">
      <button
        v-for="p in PICKERS"
        :key="p.id"
        type="button"
        :aria-pressed="p.id === preset.id"
        :disabled="judging"
        @click="choosePreset(p.id)"
      >
        {{ p.name }}
      </button>
    </div>
    <div v-if="automatic.mains.length > 1" class="main-pick">
      <label for="main-provider"><b>Automatic runs on</b></label>
      <select id="main-provider" class="select" :value="automatic.main" :disabled="judging" @change="ai.choices.main = ($event.target as HTMLSelectElement).value as ProviderId">
        <option v-for="p in automatic.mains" :key="p" :value="p">{{ PROVIDERS[p] }}</option>
      </select>
      <span class="muted small">{{ preset.id === AUTOMATIC.id ? 'Every Role it can fill runs on this one.' : `Only the Automatic Preset uses this. The ${preset.name} Preset has its own models.` }}</span>
    </div>
  </section>

  <section class="section" aria-labelledby="roles-h">
    <div class="section-h">
      <h2 id="roles-h">Roles</h2>
      <span class="muted">A verifier from another model family than the writer gives a stronger check</span>
    </div>
    <div class="sheet scroll">
      <table class="table roles-table">
        <thead>
          <tr><th scope="col">Role</th><th scope="col">Model</th><th scope="col">What it does</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in ROLE_ROWS" :key="row.role">
            <td><b>{{ row.label }}</b></td>
            <td>
              <span class="role-pick">
                <select
                  class="select"
                  :aria-label="`${row.label} model`"
                  :value="roles[row.role] ? value(roles[row.role]!) : ''"
                  :disabled="judging"
                  @change="pick(row.role, ($event.target as HTMLSelectElement).value)"
                >
                  <option v-if="!roles[row.role]" value="" disabled>Nothing connected fills this Role</option>
                  <optgroup v-for="g in groups.filter((x) => x.models.length)" :key="g.provider" :label="g.label">
                    <option v-for="m in g.models" :key="m.id" :value="`${m.provider}|${m.id}`">
                      {{ m.provider === roles[row.role]?.provider && m.id === roles[row.role]?.model ? describeChoice(roles[row.role]!) : m.label }}
                    </option>
                  </optgroup>
                </select>
                <span v-if="checkedOn(roles[row.role])" class="tag">{{ checkedOn(roles[row.role]) }}</span>
                <button v-else-if="unchecked(row.role)" class="btn" type="button" :disabled="found.chatgpt?.busy || found.local?.busy" @click="checkPick(row.role)">Check this model</button>
                <template v-if="row.role === 'verifier'">
                  <span v-if="family === 'same'" class="v v-warn">Same family as the writer</span>
                  <span v-else-if="family === 'other'" class="v v-ok">Other family</span>
                  <span v-else-if="familyWarning" class="v v-warn">Family not known</span>
                </template>
              </span>
            </td>
            <td class="muted">{{ row.does }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="checkedHere && found[checkedHere]" class="meta" role="status">{{ found[checkedHere]?.said }}</p>
    <p v-else-if="ROLE_ROWS.some((r) => unchecked(r.role))" class="meta">Knowsis has not checked a model picked here, so it is sent no picture. Check this model asks it a few tiny questions to see whether it reads images.</p>
    <p v-if="ROLE_ROWS.some((r) => checkedOn(roles[r.role])) && !(checkedHere && found[checkedHere]?.said.includes(CAVEAT))" class="meta">{{ CAVEAT }}</p>
    <p v-if="familyWarning" class="inset" role="status">{{ familyWarning }}</p>
  </section>

  <div class="cols">
    <section class="col-wide" aria-labelledby="prov-h">
      <h2 id="prov-h">Providers</h2>
      <p v-if="automaticRunsOn" class="muted small" role="status">Automatic runs on {{ automaticRunsOn }}. Change it under Preset, above.</p>
      <div class="sheet rows">
        <div v-for="row in KEY_ROWS" :key="row.provider" class="row">
          <div class="what">
            <b>{{ PROVIDERS[row.provider] }}</b>
            <span class="meta">
              <template v-if="connected(row.provider)"><span class="mono">{{ masked(row.provider) }}</span> · </template>
              {{ row.blurb }}
            </span>
            <span v-if="report(row.provider)" class="meta" role="status">{{ report(row.provider) }}</span>
            <form v-if="editing === row.provider" class="key-form" @submit.prevent="save(row.provider)">
              <label class="sr" :for="`key-${row.provider}`">{{ PROVIDERS[row.provider] }} API key</label>
              <input
                :id="`key-${row.provider}`"
                v-model="drafts[row.provider]"
                class="select"
                type="password"
                autocomplete="off"
                spellcheck="false"
                placeholder="Paste your API key"
              />
              <button class="btn" type="submit">Save and test</button>
              <a class="meta" :href="row.keysAt" target="_blank" rel="noopener">Get a key</a>
            </form>
          </div>
          <span :class="status(row.provider).cls">{{ status(row.provider).text }}</span>
          <span class="actions">
            <template v-if="connected(row.provider)">
              <button class="btn" type="button" :disabled="tests[row.provider] === 'testing'" @click="test(row.provider)">Test</button>
              <button class="btn" type="button" @click="remove(row.provider)">Remove key</button>
            </template>
            <button v-else-if="editing !== row.provider" class="btn" type="button" @click="editing = row.provider">Add key</button>
          </span>
        </div>

        <div class="row">
          <div class="what">
            <b>Models on your computer</b>
            <span class="meta">Ollama, LM Studio or any OpenAI-compatible server</span>
            <form class="key-form" @submit.prevent="saveLocal">
              <label class="sr" for="local-url">Model server address</label>
              <input id="local-url" v-model="drafts.local" class="select mono" type="url" spellcheck="false" />
              <button class="btn" type="submit">Save and test</button>
            </form>
            <LocalReport :report="report('local')" :setup="setup" />
            <span v-if="found.local" class="meta" role="status">{{ found.local.said }}</span>
          </div>
          <span :class="status('local').cls">{{ status('local').text }}</span>
          <button v-if="ai.connections.local" class="btn" type="button" @click="remove('local')">Forget</button>
        </div>
      </div>
    </section>
  </div>
  </div>
  </details>

  <div class="cols">
    <section class="col-wide" aria-labelledby="pub-h">
      <h2 id="pub-h">Publishing</h2>
      <div class="sheet rows">
        <div class="row">
          <div class="what">
            <b>GitHub</b>
            <span class="meta">
              <template v-if="publishing.token"><span class="mono">····{{ publishing.token.slice(-4) }}</span> · </template>
              Publishes study pages to GitHub Pages. Use a fine-grained token for all repositories with Administration, Contents and Pages set to read and write.
            </span>
            <span v-if="github.message" class="meta" role="status">{{ github.message }}</span>
            <form v-if="editing === 'github'" class="key-form" @submit.prevent="saveGithub">
              <label class="sr" for="key-github">GitHub token</label>
              <input id="key-github" v-model="drafts.github" class="select" type="password" autocomplete="off" spellcheck="false" placeholder="Paste a fine-grained token" />
              <button class="btn" type="submit">Save and test</button>
              <a class="meta" :href="TOKEN_URL" target="_blank" rel="noopener">Make a token</a>
            </form>
          </div>
          <span :class="githubStatus.cls">{{ githubStatus.text }}</span>
          <span class="actions">
            <template v-if="publishing.token">
              <button class="btn" type="button" :disabled="github.state === 'testing'" @click="testGithub">Test</button>
              <button class="btn" type="button" @click="removeGithub">Remove token</button>
            </template>
            <button v-else-if="editing !== 'github'" class="btn" type="button" @click="editing = 'github'">Add token</button>
          </span>
        </div>
      </div>
    </section>

    <aside class="col-narrow notes" aria-label="Notes">
      <section class="inset stack" aria-labelledby="pack-h">
        <h3 id="pack-h">Have Claude Pro or Google AI Pro?</h3>
        <p>
          Those plans can’t be used inside other apps. Run the same pipelines with the Knowsis Skill Pack inside Claude
          Code, claude.ai, Antigravity or Gemini CLI.
        </p>
        <a class="btn" href="https://github.com/KAOPUNnawit/knowsis-skills" target="_blank" rel="noopener">Get the Skill Pack</a>
      </section>
      <section class="sheet pad stack" aria-labelledby="where-h">
        <h3 id="where-h">Where your keys go</h3>
        <p class="muted small">
          Keys are saved in this browser only. Each one is sent only to its own provider, in a request header, never
          through Knowsis’s server. Remove a key here, or clear this site’s data, to delete it.
        </p>
      </section>
    </aside>
  </div>
</template>

<style scoped>
.role-pick { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.role-pick .select { max-width: 100%; }
@media (max-width: 640px) {
  .roles-table th:nth-child(3), .roles-table td:nth-child(3) { display: none; }
  .roles-table td:nth-child(2) { width: 100%; }
  .role-pick .select { width: 100%; }
}
.chatgpt .what { gap: 8px; }
.main-pick { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; margin-top: 12px; }
.advanced > summary { padding: 12px 20px; font: 600 14px/20px var(--f-body); cursor: pointer; }
.advanced-body { display: flex; flex-direction: column; gap: 32px; padding: 8px 20px 24px; }
.key-form { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 8px; }
.key-form input { flex: 1 1 220px; min-width: 0; }
.notes { display: flex; flex-direction: column; gap: 16px; }
.stack { display: flex; flex-direction: column; gap: 10px; }
.small { font-size: 13.5px; }
</style>

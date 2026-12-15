<script setup lang="ts">
import { ref, watch } from 'vue';
import { shareUrl } from '../gallery.ts';
import { justPublished, publishing } from '../publish.ts';

// The dialog for putting a site on GitHub Pages or in a ZIP. The caller does the publishing; this holds the form, the token prompt and the confirmation.
defineProps<{
  heading: string;
  repoLabel: string;
  /** What the person must tick before publishing; with none, the button is always ready. */
  confirm?: string;
  zipNote: string;
  /** Why publishing is not ready yet; while set, both actions stay disabled. */
  lock?: string;
  busy: string | undefined;
  error: string | undefined;
}>();
const repo = defineModel<string>('repo', { required: true });
const emit = defineEmits<{ publish: []; zip: []; close: [] }>();

const el = ref<HTMLDialogElement>();
const allowed = ref(false);
// A page that is up can be offered to other students. The dialog has closed by then, so the offer is a line at the bottom of the screen.
const offered = ref(false);
watch(justPublished, () => (offered.value = true));

defineExpose({
  open() {
    allowed.value = false;
    offered.value = false;
    el.value?.showModal();
  },
  close: () => el.value?.close(),
});
</script>

<template>
  <dialog ref="el" class="sheet pad publish" aria-labelledby="publish-h" @close="emit('close')">
    <div class="stack">
      <h2 id="publish-h">{{ heading }}</h2>
      <slot name="files" />
      <form v-if="publishing.token" class="stack" @submit.prevent="emit('publish')">
        <h3>GitHub Pages</h3>
        <label class="field">{{ repoLabel }}
          <input v-model.trim="repo" class="select mono" required pattern="[A-Za-z0-9._\-]+" spellcheck="false" />
        </label>
        <slot />
        <label v-if="confirm" class="check">
          <input v-model="allowed" type="checkbox" />
          <span>{{ confirm }}</span>
        </label>
        <button class="btn btn-primary" type="submit" :disabled="(Boolean(confirm) && !allowed) || !repo || Boolean(busy) || Boolean(lock)" :title="lock">{{ busy ?? 'Publish to GitHub Pages' }}</button>
      </form>
      <p v-else class="inset">To publish a link, add a GitHub token in <RouterLink to="/connections">AI connections</RouterLink>.</p>
      <p v-if="error" class="inset lock" role="alert">{{ error }}</p>
      <h3>Or download</h3>
      <p class="muted small">{{ zipNote }}</p>
      <div class="actions">
        <button class="btn" type="button" :disabled="Boolean(busy) || Boolean(lock)" :title="lock" @click="emit('zip')">Download ZIP</button>
        <button class="btn btn-quiet" type="button" @click="el?.close()">Close</button>
      </div>
    </div>
  </dialog>
  <Teleport defer to="#lines">
    <p v-if="offered && justPublished" class="toast" role="status">
      Want other students to find it?
      <span class="acts">
        <a class="btn" :href="shareUrl(justPublished.page)" target="_blank" rel="noopener">Share with other students<span class="sr"> (opens in a new tab)</span></a>
        <button class="btn" type="button" @click="offered = false">Not now</button>
      </span>
    </p>
  </Teleport>
</template>

<style scoped>
.toast { flex-wrap: wrap; padding-block: 8px; }
.acts { display: flex; flex-wrap: wrap; gap: 8px; }
.toast .acts .btn { margin: 0; }
.stack { display: flex; flex-direction: column; gap: 10px; }
.small { font-size: 12.5px; }
.lock { color: var(--warn); }
.field { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.publish { width: min(560px, calc(100vw - 32px)); border: 1px solid var(--rule); }
.publish::backdrop { background: rgb(15 20 30 / 0.35); }
.check { display: flex; gap: 10px; align-items: flex-start; line-height: 1.45; }
.check input { margin-top: 4px; }
</style>

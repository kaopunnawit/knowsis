<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, shallowRef, watch } from 'vue';
import { RouterLink, RouterView, START_LOCATION, useRoute, useRouter } from 'vue-router';
import { CONNECT, anyConnection, asking, canWrite, doing, preset } from './ai.ts';
import { APP, DIGESTED, KNOWSIS, PROMAX } from './brand.ts';
import { IN_APP, detectCompanion, local, oldAppCause } from './companion.ts';
import { checkHosted, hosted } from './hosted.ts';
import { MARK } from './mark.ts';
const router = useRouter();
// The first screen's code comes first: the history and the Job store load once the router has that screen, so they
// do not share a slow line with it. A first screen that fails to load still gets them.
const first = router.isReady().catch(() => undefined);
const drawn = ref(false);
void first.then(() => (drawn.value = true));
const RecentJobs = defineAsyncComponent(() => import('./components/RecentJobs.vue'));

// A person signed in with ChatGPT has a Connection once the Companion has answered, so the question waits for its
// health and plan, and not for what it can transcribe with (#431).
const heard = ref(false);
const detected = detectCompanion().then(() => (heard.value = true));
// In the Knowsis App, Knowsis's Claude runs only while no AI of the person's own is connected (ai.ts), and a ChatGPT
// sign-in is known once the Companion has answered, so the site is asked after: nothing runs on Knowsis's account first.
void (IN_APP ? detected.then(checkHosted) : checkHosted());

const route = useRoute();
// The question of how to connect an AI (#399) loads only when it is asked: it brings the gateway's connection test.
const ConnectDialog = defineAsyncComponent(() => import('./components/ConnectDialog.vue'));
// This tab chose to look around without an AI, so the question no longer opens by itself; a new tab asks again (#411).
// One plain flag, nothing about a plan or a key. A browser that refuses storage asks again on each load.
const LOOKING = 'knowsis.lookAround';
const looking = ref(false);
try {
  looking.value = sessionStorage.getItem(LOOKING) === 'true';
} catch {}
function lookAround() {
  looking.value = true;
  try {
    sessionStorage.setItem(LOOKING, 'true');
  } catch {}
}
// The question belongs to the screen it is over, so leaving that screen closes it with no warning. While nothing
// connected can write, every screen but Home and For MDCU asks on arrival, whatever brought the person there: a link,
// the menu, Back, an address typed in or a reload. Not before the site has said whether Claude runs on Knowsis's
// account, which is then everyone's AI, nor before the Companion has answered. Home and For MDCU are known by name, so
// no address that shows them asks, such as #/mdcu/ or #/MDCU; nor does the start, before the first screen has opened.
const QUIET = ['home', 'mdcu'];
watch([() => route.path, () => hosted.state !== 'checking' && heard.value], ([path, ready], [left]) => {
  if (path !== left) asking.value = false;
  if (ready && !canWrite.value && !looking.value && route.matched.length && !QUIET.includes(String(route.name))) asking.value = true;
});
// A link asks with ?connect on any screen. The address loses it, so a reload asks nothing more, and a person whose AI
// can write is not asked.
watch([() => route.query.connect, () => hosted.state], async ([asked, state]) => {
  if (asked === undefined || state === 'checking') return;
  const { connect: _, ...query } = route.query;
  await router.replace({ query });
  if (!canWrite.value) asking.value = true;
});
// On a phone the sidebar is a bar with a Menu button. The menu closes when a link is chosen, on Escape, on a tap on the
// screen below, when focus moves on to that screen, and when the browser goes back or forward. The first screen
// finishing its load does not close it, so a menu opened meanwhile stays open.
const menuOpen = ref(false);
const reopened = ref(0);
// The address the person asked for last. A screen that fails after they have moved on says nothing.
let wanted: string | undefined;
// A screen opened again is a new mount at the address in view, where the router's scroll rule keeps the place.
function reopen() {
  wanted = route.fullPath;
  reopened.value++;
  scrollTo(0, 0);
}
const menuButton = ref<HTMLButtonElement>();
const screen = ref<HTMLElement>();
function onKey(event: KeyboardEvent) {
  if (event.key !== 'Escape') return;
  menuOpen.value = false;
  menuButton.value?.focus();
}
// Escape closes the menu wherever the focus is, so the key is heard on the page while the menu is open.
watch(menuOpen, (open) => (open ? document.addEventListener('keydown', onKey) : document.removeEventListener('keydown', onKey)));
// Heard before the link itself hears the click: a screen already loaded opens at once, and that closes the menu first.
async function onLink(event: MouseEvent) {
  const link = (event.target as Element).closest('a');
  if (!link) return;
  // A link to the bare address of the screen in view asks for nothing new. Followed from a Job's address it would take
  // the Job out of it and mount the screen again, and whatever is half typed there would be lost. So the click is
  // stopped, and the router is told to stay: that calls off a screen that is still loading from an earlier click.
  // After Back, or an address typed in, the address already names the screen that is loading, and that screen comes.
  // Before any screen has opened, as when the first one failed to load, no link is the screen in view.
  const plain = event.button === 0 && !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey);
  if (plain && route.matched.length && link.href === `${location.href.split('#')[0]}#${route.path}`) {
    event.preventDefault();
    if (router.options.history.location === route.fullPath) {
      wanted = route.fullPath;
      void router.push(route.fullPath);
    }
  }
  // On AI connections itself, the question of how to connect opens in place, and the history gains no second entry.
  if (plain && route.path === '/connections' && link.href.endsWith(`#${CONNECT}`)) {
    event.preventDefault();
    void router.replace(CONNECT);
  }
  if (!menuOpen.value) return;
  menuOpen.value = false;
  // The chosen link is hidden with the menu; the focus goes on to the screen, not back to the top of the page.
  await nextTick();
  screen.value?.focus({ preventScroll: true });
}
function closeOnLeaving(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && !(event.currentTarget as Element).contains(event.relatedTarget)) menuOpen.value = false;
}
// A screen's code is fetched when the screen is first opened. When that fails the screen in view stays, so a line says
// so and offers the address again. The line goes once any screen opens.
const unloaded = ref<string>();
router.beforeEach((to) => void (wanted = to.fullPath));
router.onError((error, to) => {
  console.error(error);
  if (to.fullPath !== wanted) return;
  unloaded.value = to.fullPath;
});
function retry() {
  const to = unloaded.value!;
  // An address typed in, or asked for on a first load, is still in the bar: it is taken again, not added a second time.
  const again = router.options.history.location === to ? router.replace(to) : router.push(to);
  // The failure is told by the line; the promise says it a second time.
  again.catch(() => undefined);
}
router.afterEach((_to, from, failure) => {
  if (!failure) unloaded.value = undefined;
  if (from !== START_LOCATION) menuOpen.value = false;
});
// The Jobs' code stays out of the first download, and loads after the first screen's.
const jobStore = shallowRef<typeof import('./jobs.ts')>();
void first.then(() => import('./jobs.ts')).then((store) => (jobStore.value = store));

// A save the Jobs' code refused because another tab deleted the Job; the line goes when the address changes.
const refused = computed(() => jobStore.value?.deleted.value !== undefined);
watch(() => route.fullPath, () => jobStore.value && (jobStore.value.deleted.value = undefined));

const main = [
  { to: '/', label: 'Home' },
  { to: '/mdcu', label: 'For MDCU' },
  { to: '/lecture', label: DIGESTED },
  { to: '/tutoring', label: 'Peer Tutoring Studio' },
  { to: '/handout', label: PROMAX },
];
const misc = [
  { to: '/case', label: 'Case presentation', preview: true },
  { to: '/spot', label: 'Spot test', preview: true },
  { to: '/playground', label: 'Playground', preview: true },
  { to: '/misc', label: 'Examples', preview: false },
];
// Folded when the Studio opens elsewhere; open on any screen of the group, review screens included. The person's own
// fold or open stays until the route next moves to a screen of the group.
const inGroup = (path: string) => misc.some((item) => path === item.to || path.startsWith(`${item.to}/`));
const groupOpen = ref(inGroup(route.path));
watch(() => route.path, (path) => inGroup(path) && (groupOpen.value = true));
</script>

<template>
  <div class="app">
    <aside class="side" aria-label="Knowsis" @click.capture="onLink" @focusout="closeOnLeaving">
      <div class="brand">
        <!-- eslint-disable-next-line vue/no-v-html -- the shapes come from our own favicon.svg -->
        <svg width="24" height="24" :viewBox="MARK.viewBox" fill="currentColor" aria-hidden="true" v-html="MARK.shapes" />
        {{ KNOWSIS }}
        <button ref="menuButton" class="btn menu" type="button" :aria-expanded="menuOpen" aria-controls="side-menu" @click="menuOpen = !menuOpen">Menu</button>
      </div>
      <div id="side-menu" class="side-menu" :class="{ open: menuOpen }">
        <RouterLink class="btn btn-primary" to="/handout">New material</RouterLink>
        <nav class="nav" aria-label="Main">
          <RouterLink v-for="item in main" :key="item.to" :to="item.to">{{ item.label }}</RouterLink>
          <details class="more" :open="groupOpen" @toggle="groupOpen = ($event.target as HTMLDetailsElement).open">
            <summary>Miscellaneous</summary>
            <RouterLink v-for="item in misc" :key="item.to" :to="item.to">
              {{ item.label }}<span v-if="item.preview" class="tag">Preview</span>
            </RouterLink>
          </details>
        </nav>
        <RecentJobs v-if="drawn" @reopen="reopen" />
        <div class="model">
          <template v-if="anyConnection">
            <span class="eyebrow">Preset · {{ preset.name }}</span>
            <span>{{ doing('writer') }}</span>
            <span>{{ doing('verifier') }}</span>
          </template>
          <template v-else>
            <span class="eyebrow">No AI connected yet</span>
            <span>Connect an AI to start. {{ oldAppCause }}</span>
          </template>
          <span class="mode" :class="{ on: local.version }">{{ local.version ? `${APP} · Companion ${local.version}` : 'Knowsis Web' }}</span>
          <!-- With no AI connected, the screen opens on the question of how to connect one. -->
          <RouterLink :to="anyConnection ? '/connections' : CONNECT">AI connections</RouterLink>
        </div>
      </div>
    </aside>
    <main ref="screen" class="main" tabindex="-1" @click="menuOpen = false">
      <div class="wrap">
        <!-- A screen loads its Job once, so another Job in the address mounts it again, and so does a Recent row whose
             Job the address already names while the screen shows another. -->
        <RouterView :key="`${String(route.query.job ?? '')} ${reopened}`" />
        <!-- Last in the screen, so the lines hold to the bottom of the window however far the screen is scrolled. A
             screen's own line is drawn in here too, so the lines stack and none covers another. -->
        <div id="lines" class="toasts">
          <p v-if="refused" class="toast" role="alert">
            {{ jobStore?.DELETED }}
            <RouterLink class="btn" to="/library">Open the Library</RouterLink>
          </p>
          <p v-if="unloaded" class="toast" role="alert">
            That screen did not load. Check the connection and try again, or reload the page if it keeps failing.
            <button class="btn" type="button" @click="retry">Try again</button>
          </p>
        </div>
      </div>
    </main>
    <!-- One question, whatever asked it: arriving, ?connect, or the AI connections screen's button. -->
    <ConnectDialog v-if="asking" :warn="!looking" @look-around="lookAround" @close="asking = false" />
  </div>
</template>

<style scoped>
.mode { margin-top: 6px; font: 500 11.5px var(--f-mono); letter-spacing: 0.04em; color: var(--ink-2); }
.mode.on { color: var(--ok); }
</style>

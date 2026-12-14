import { createRouter, createWebHashHistory } from 'vue-router';

// Hash routes so the static build works on GitHub Pages without a server rewrite.
export const router = createRouter({
  history: createWebHashHistory(),
  // A new screen opens at its top, and so does another Job on the same screen. Back and Forward return to the place
  // that was left, and any other change of the address on one screen (a query taken away) leaves the page where it is.
  scrollBehavior: (to, from, saved) => saved ?? (to.path === from.path && to.query.job === from.query.job ? false : { top: 0 }),
  routes: [
    { path: '/', name: 'home', component: () => import('./views/HomeView.vue') },
    { path: '/library', name: 'library', component: () => import('./views/LibraryView.vue') },
    { path: '/lecture', name: 'lecture', component: () => import('./views/LectureView.vue') },
    { path: '/tutoring', name: 'tutoring', component: () => import('./views/DeckView.vue') },
    { path: '/tutoring/review', name: 'deck-review', component: () => import('./views/DeckReviewView.vue') },
    { path: '/handout', name: 'handout', component: () => import('./views/HandoutView.vue') },
    { path: '/case', name: 'case', component: () => import('./views/CaseView.vue') },
    { path: '/case/review', name: 'case-review', component: () => import('./views/CaseReviewView.vue') },
    { path: '/spot', name: 'spot', component: () => import('./views/SpotView.vue') },
    { path: '/spot/review', name: 'spot-review', component: () => import('./views/SpotReviewView.vue') },
    { path: '/playground', name: 'playground', component: () => import('./views/PlaygroundView.vue') },
    { path: '/mdcu', name: 'mdcu', component: () => import('./views/MdcuView.vue') },
    // The screen was the Gallery; an old link still opens it.
    { path: '/gallery', redirect: '/mdcu' },
    { path: '/misc', name: 'misc', component: () => import('./views/MiscView.vue') },
    { path: '/review', name: 'review', component: () => import('./views/ReviewView.vue') },
    { path: '/guide', name: 'guide', component: () => import('./views/GuideView.vue') },
    { path: '/connections', name: 'connections', component: () => import('./views/ConnectionsView.vue') },
    // Any other address: a mistyped or outdated link says so, and keeps the address as typed.
    { path: '/:rest(.*)*', name: 'no-screen', component: () => import('./views/NoScreenView.vue') },
  ],
});

// The router hears the browser change the address, as when one is typed in, only once its first screen has opened. A
// change while that screen still loads would be lost and the bar set back, so until then it opens the screen asked for.
// A screen whose code fails to load is said on screen by App.vue; the rejection is not also left unhandled.
const early = () => void router.replace(router.options.history.location).catch(() => undefined);
const stop = () => removeEventListener('popstate', early);
addEventListener('popstate', early);
void router.isReady().then(stop, stop);

import { createApp } from 'vue';
import App from './App.vue';
import { IN_APP } from './companion.ts';
import { router } from './router.ts';
import './gallery.ts';
import './styles/fonts.css';
import './styles/knowsis.css';

// In the Knowsis App's window, a link to another site opens in the person's browser: the window shows only the Studio,
// and has no Back button to return to it. The App opens a link that asks for a new window there (pywebview). A link to
// anything but a website (a file on this computer, say) opens nowhere. A file dropped anywhere but on a file input
// would replace the Studio with that file, so the window takes no drop there.
if (IN_APP) {
  document.addEventListener(
    'click',
    (event) => {
      const link = (event.target as Element | null)?.closest?.('a[href]');
      if (!(link instanceof HTMLAnchorElement) || link.origin === location.origin || link.hasAttribute('download')) return;
      if (/^https?:$/.test(link.protocol)) link.target = '_blank';
      else event.preventDefault();
    },
    true,
  );
  for (const type of ['dragover', 'drop']) {
    document.addEventListener(type, (event) => {
      if (!(event.target instanceof HTMLInputElement && event.target.type === 'file')) event.preventDefault();
    });
  }
}

createApp(App).use(router).mount('#app');

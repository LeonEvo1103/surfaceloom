import DefaultTheme from 'vitepress/theme';
import type { Theme } from 'vitepress';
import HomePage from './HomePage.vue';
import './style.css';
import './home.css';
import './sections.css';

export default {
  extends: DefaultTheme,
  enhanceApp({ app, router }) {
    app.component('HomePage', HomePage);
    if (typeof window !== 'undefined') {
      const scrollActiveSidebarItem = () => {
        window.requestAnimationFrame(() => {
          const active = document.querySelector<HTMLElement>('.VPSidebar .is-active > .item, .VPSidebar a.is-active');
          active?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        });
      };
      const prev = router.onAfterRouteChange;
      router.onAfterRouteChange = (to) => {
        prev?.(to);
        scrollActiveSidebarItem();
      };
      window.addEventListener('load', scrollActiveSidebarItem, { once: true });
    }
  },
} satisfies Theme;

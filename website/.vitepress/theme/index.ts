import DefaultTheme from 'vitepress/theme';
import type { Theme } from 'vitepress';
import HomePage from './HomePage.vue';
import './style.css';
import './home.css';
import './sections.css';

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) { app.component('HomePage', HomePage); },
} satisfies Theme;

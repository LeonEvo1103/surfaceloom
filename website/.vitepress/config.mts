import { defineConfig, type HeadConfig } from 'vitepress';

const siteName = 'SurfaceLoom';
const origin = 'https://leonevo1103.github.io';
const base = '/surfaceloom/';
const repository = 'https://github.com/LeonEvo1103/surfaceloom';

export default defineConfig({
  title: siteName,
  description: 'Test AI agent approvals, tool calls, and side effects with repeatable browser workflows and verifiable evidence.',
  lang: 'en-US',
  base,
  srcDir: './content',
  srcExclude: ['public/**'],
  lastUpdated: true,
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: `${base}mark.svg` }],
    ['meta', { name: 'theme-color', content: '#0d1b27' }],
    ['meta', { name: 'google-site-verification', content: 'kJm0XCNSoEba193mtntaH2z8gjJCrr_J-z0Ec3G6sPA' }],
  ],
  sitemap: { hostname: `${origin}${base}` },
  // `title` and `description` are the values VitePress renders into <title> and the meta description.
  transformHead({ pageData, title, description }) {
    if (pageData.relativePath === '404.md') return [['meta', { name: 'robots', content: 'noindex' }]];
    const path = pageData.relativePath.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '.html');
    const url = `${origin}${base}${path}`;
    const head: HeadConfig[] = [
      ['link', { rel: 'canonical', href: url }],
      ['meta', { property: 'og:type', content: 'website' }],
      ['meta', { property: 'og:site_name', content: siteName }],
      ['meta', { property: 'og:title', content: title }],
      ['meta', { property: 'og:description', content: description }],
      ['meta', { property: 'og:url', content: url }],
      ['meta', { name: 'twitter:card', content: 'summary' }],
    ];
    if (path === '') {
      const sourceCode = {
        '@context': 'https://schema.org',
        '@type': 'SoftwareSourceCode',
        name: siteName,
        description,
        url,
        codeRepository: repository,
        license: 'https://opensource.org/license/mit',
        programmingLanguage: ['TypeScript', 'Swift', 'C#'],
      };
      head.push(['script', { type: 'application/ld+json' }, JSON.stringify(sourceCode).replace(/</g, '\\u003c')]);
    }
    return head;
  },
  themeConfig: {
    logo: { light: '/brand/surfaceloom-symbol.svg', dark: '/brand/surfaceloom-symbol-dark.svg', alt: '' },
    nav: [
      { text: 'Quick start', link: '/guide/quick-start' },
      { text: 'Tutorials', link: '/tutorials/approval-testing' },
      { text: 'Capabilities', link: '/guide/capabilities' },
      { text: 'Reference', link: '/guide/reference' },
    ],
    sidebar: [
      { text: 'Start here', items: [
        { text: 'Run your first example', link: '/guide/quick-start' },
        { text: 'Support & limitations', link: '/guide/capabilities' },
      ] },
      { text: 'Test agent behavior', items: [
        { text: 'Verify approval rejection', link: '/tutorials/approval-testing' },
        { text: 'Catch duplicate tool effects', link: '/tutorials/tool-side-effects' },
      ] },
      { text: 'Build with SurfaceLoom', items: [
        { text: 'Timeouts & runtime helpers', link: '/guide/runtime-helpers' },
        { text: 'API & architecture reference', link: '/guide/reference' },
      ] },
    ],
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: repository }],
    editLink: { pattern: `${repository}/edit/main/website/content/:path` },
    outline: [2, 3],
    footer: {
      message: 'Experimental framework · MIT licensed · No stable API guarantee',
      copyright: 'SurfaceLoom contributors',
    },
  },
});

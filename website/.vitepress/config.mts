import { defineConfig, type HeadConfig } from 'vitepress';

const siteName = 'SurfaceLoom';
const origin = 'https://leonevo1103.github.io';
const base = '/surfaceloom/';
const repository = 'https://github.com/LeonEvo1103/surfaceloom';
// Link-preview card, rendered from public/social-card.svg by buildEnd; see website/README.md.
const socialCardWidth = 1200;
const socialCardHeight = 630;
const socialCardImage = `social-card-${socialCardWidth}x${socialCardHeight}.png`;

const blogSidebarGroup = {
  text: 'Blog & Research',
  link: '/blog/',
  items: [
    {
      text: 'Field Studies',
      collapsed: false,
      items: [
        { text: 'SurfaceLoom in the wild', link: '/blog/surfaceloom-in-the-wild' },
      ],
    },
    {
      text: 'Empirical Research',
      collapsed: false,
      items: [
        { text: 'Siever empirical study', link: '/blog/siever-mutation-testing-empirical-study' },
      ],
    },
  ],
};

const sidebar = [
  { text: 'Start here', items: [
    { text: 'Caught in the wild', link: '/guide/caught-in-the-wild' },
    { text: 'Run your first example', link: '/guide/quick-start' },
    { text: 'Test your own AI agent', link: '/guide/testing-your-own-agent' },
    { text: 'Vs Playwright & LLM evals', link: '/guide/when-to-use' },
    { text: 'Support & limitations', link: '/guide/capabilities' },
  ] },
  { text: 'Test agent behavior', items: [
    { text: 'Verify approval rejection', link: '/tutorials/approval-testing' },
    { text: 'Stop and cancel races', link: '/tutorials/stop-and-cancel-race-conditions' },
    { text: 'Approval failure rollback', link: '/tutorials/optimistic-approval-rollback' },
    { text: 'Catch duplicate tool effects', link: '/tutorials/tool-side-effects' },
  ] },
  { text: 'Architecture & concepts', items: [
    { text: 'CaseSpecs & Reporter v3', link: '/guide/case-spec-and-reporting' },
    { text: 'MCP service & LLM Judge', link: '/guide/mcp-and-llm-judge' },
    { text: 'Windows UIA & macOS AX', link: '/guide/native-desktop' },
  ] },
  { text: 'Build with SurfaceLoom', items: [
    { text: 'Timeouts & runtime helpers', link: '/guide/runtime-helpers' },
    { text: 'API & architecture reference', link: '/guide/reference' },
  ] },
  blogSidebarGroup,
];

export default defineConfig({
  title: siteName,
  description: 'Test AI agent approvals, tool calls, and side effects with repeatable browser workflows and verifiable evidence.',
  lang: 'en-US',
  base,
  srcDir: './content',
  srcExclude: ['public/**'],
  lastUpdated: true,
  head: [
    ['link', { rel: 'alternate', type: 'text/plain', href: `${base}llms.txt`, title: `${siteName} LLM documentation index` }],
    ['link', { rel: 'icon', type: 'image/svg+xml', href: `${base}mark.svg` }],
    ['meta', { name: 'theme-color', content: '#0d1b27' }],
    ['meta', { name: 'google-site-verification', content: 'kJm0XCNSoEba193mtntaH2z8gjJCrr_J-z0Ec3G6sPA' }],
    ['meta', { property: 'og:image', content: `${origin}${base}${socialCardImage}` }],
    ['meta', { property: 'og:image:width', content: String(socialCardWidth) }],
    ['meta', { property: 'og:image:height', content: String(socialCardHeight) }],
    ['meta', { property: 'og:image:alt', content: `${siteName} — Open-source AI agent testing framework` }],
    ['meta', { name: 'twitter:image', content: `${origin}${base}${socialCardImage}` }],
    ['meta', { name: 'twitter:image:alt', content: `${siteName} — Open-source AI agent testing framework` }],
  ],
  async buildEnd({ srcDir, outDir }) {
    const { writeLlmsCorpus } = await import('./llms.mts');
    await writeLlmsCorpus({ srcDir, outDir, sidebar, siteUrl: `${origin}${base}`, repository });
    // Loaded here so the dev server never loads the renderer.
    const { readFile, writeFile } = await import('node:fs/promises');
    const { createRequire } = await import('node:module');
    const { initWasm, Resvg } = await import('@resvg/resvg-wasm');
    await initWasm(readFile(createRequire(import.meta.url).resolve('@resvg/resvg-wasm/index_bg.wasm')));
    const renderCheckedPng = async (svgRelativePath: string, outputName: string, width: number, height: number) => {
      const rendered = new Resvg(await readFile(`${srcDir}/${svgRelativePath}`), {
        fitTo: { mode: 'width', value: width },
        font: { loadSystemFonts: false },
      }).render();
      // resvg silently ignores all options when one is invalid; never publish a size the head misstates.
      if (rendered.width !== width || rendered.height !== height) {
        throw new Error(`${outputName} rendered at ${rendered.width}x${rendered.height}, expected ${width}x${height}`);
      }
      await writeFile(`${outDir}/${outputName}`, rendered.asPng());
    };
    await renderCheckedPng('public/social-card.svg', socialCardImage, socialCardWidth, socialCardHeight);
  },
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
      ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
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
        runtimePlatform: ['Node.js', 'macOS', 'Windows'],
        keywords: [
          'AI agent testing',
          'approval testing',
          'tool side effects',
          'Playwright',
          'Model Context Protocol',
          'MCP',
          'LLM Judge',
          'Windows UI Automation',
          'macOS Accessibility',
        ],
      };
      head.push(['script', { type: 'application/ld+json' }, JSON.stringify(sourceCode).replace(/</g, '\\u003c')]);
    } else {
      const headline = pageData.title || siteName;
      const section = path.startsWith('blog/')
        ? 'Blog'
        : path.startsWith('tutorials/')
          ? 'Tutorials'
          : 'Guide';
      const articleGraph = {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'TechArticle',
            headline,
            description,
            url,
            inLanguage: 'en-US',
            articleSection: section,
            isPartOf: { '@type': 'WebSite', name: siteName, url: `${origin}${base}` },
            about: { '@type': 'SoftwareSourceCode', name: siteName, codeRepository: repository },
          },
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: siteName, item: `${origin}${base}` },
              { '@type': 'ListItem', position: 2, name: headline, item: url },
            ],
          },
        ],
      };
      head.push(['script', { type: 'application/ld+json' }, JSON.stringify(articleGraph).replace(/</g, '\\u003c')]);
    }
    return head;
  },
  themeConfig: {
    logo: { light: '/brand/surfaceloom-symbol.svg', dark: '/brand/surfaceloom-symbol-dark.svg', alt: '' },
    nav: [
      { text: 'Docs', items: [
        { text: 'Quick start', link: '/guide/quick-start' },
        { text: 'Why SurfaceLoom', link: '/guide/when-to-use' },
        { text: 'Tutorials', link: '/tutorials/approval-testing' },
        { text: 'Capabilities', link: '/guide/capabilities' },
      ] },
      { text: 'Case studies', link: '/guide/caught-in-the-wild' },
      { text: 'Blog', link: '/blog/' },
      { text: 'Reference', items: [
        { text: 'Architecture & CaseSpecs', link: '/guide/case-spec-and-reporting' },
        { text: 'MCP & LLM Judge', link: '/guide/mcp-and-llm-judge' },
        { text: 'API & CLI reference', link: '/guide/reference' },
      ] },
    ],
    sidebar: {
      '/blog/': [blogSidebarGroup],
      '/': sidebar,
    },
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

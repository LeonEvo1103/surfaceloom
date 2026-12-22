import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

interface SidebarItem {
  text: string;
  link?: string;
  items?: SidebarItem[];
}

interface SidebarGroup {
  text: string;
  link?: string;
  items: SidebarItem[];
}

function collectLinks(items: SidebarItem[]): string[] {
  const out: string[] = [];
  for (const item of items) {
    if (item.link) out.push(item.link);
    if (item.items) out.push(...collectLinks(item.items));
  }
  return out;
}

export async function writeLlmsCorpus({ srcDir, outDir, sidebar, siteUrl, repository }: {
  srcDir: string;
  outDir: string;
  sidebar: SidebarGroup[];
  siteUrl: string;
  repository: string;
}) {
  const linkToPath = (link: string) => (link.endsWith('/') ? `${link.slice(1)}index` : link.slice(1));
  const paths = ['index', ...sidebar.flatMap(group => [
    ...(group.link ? [linkToPath(group.link)] : []),
    ...collectLinks(group.items).map(linkToPath),
  ])];
  const pages = await Promise.all(paths.map(async path => {
    // readFile fails the build if any listed Markdown file does not exist.
    const markdown = await readFile(join(srcDir, `${path}.md`), 'utf8');
    const frontmatter = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)!;
    // Site titles and descriptions are single-line, plain YAML scalars.
    const title = frontmatter[1].match(/^title: (.+)$/m)![1].trim();
    const description = frontmatter[1].match(/^description: (.+)$/m)![1].trim();
    return {
      path, title, description,
      url: `${siteUrl}${path === 'index' ? '' : `${path}.html`}`,
      body: markdown.slice(frontmatter[0].length).trim(),
    };
  }));
  const byPath = new Map(pages.map(page => [page.path, page]));
  const index = [
    '# SurfaceLoom',
    '> Experimental MIT TypeScript verification harness for AI agent tool approvals, closed tool-call ledgers, and independent side-effect probes. Browser Playwright approval, local stdio/loopback HTTP MCP showcase, and macOS Accessibility fixture paths are live-fixture-tested. Windows TypeScript-to-UIA live conformance (SL-P3-060) remains pending.',
    '```bash\nnpm install -D @surfaceloom/core @surfaceloom/test @surfaceloom/browser-playwright playwright-core\nnpx skills add LeonEvo1103/surfaceloom\n```',
    ...sidebar.map(group => {
      const links = [
        ...(group.link ? [group.link] : []),
        ...collectLinks(group.items),
      ];
      return `## ${group.text}\n\n${links.map(link => {
        const page = byPath.get(linkToPath(link))!;
        return `- [${page.title}](${page.url}): ${page.description}`;
      }).join('\n')}`;
    }),
    `## Full corpus & source\n\n- [Full documentation corpus](${siteUrl}llms-full.txt): All pages in sidebar order, preceded by the home page.\n- [Source repository](${repository}): Source, contracts, and verification evidence.`,
  ].join('\n\n') + '\n';
  const corpus = pages.map(page =>
    `# ${page.title}\n\nSource: ${page.url}\n\n${page.body}`,
  ).join('\n\n---\n\n') + '\n';
  for (const [name, content] of [['llms.txt', index], ['llms-full.txt', corpus]]) {
    if (!content.trim()) throw new Error(`${name} must not be empty`);
    await writeFile(join(outDir, name), content, 'utf8');
  }
}

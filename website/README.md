# Documentation website

The public site is https://leonevo1103.github.io/surfaceloom/.
It uses VitePress; the framework runtime has no dependency on the site tooling.
Vite is pinned to patched 6.4.3 through an override because VitePress 1.6.4's
default Vite 5 dependency retains development-server security advisories. The
Vue plugin supports Vite 6; validate build, preview, and development mode when
changing this override.

`@resvg/resvg-wasm` (MPL-2.0, WebAssembly, no platform binaries) is used only
at build time: the `buildEnd` hook in `.vitepress/config.mts` renders
`content/public/social-card.svg` (`1200x630`) into the build output as
`social-card-1200x630.png`, declared as `og:image` and `twitter:image`
(`summary_large_image`). The SVG does not rely on system fonts
(`loadSystemFonts: false`). Link previews do not accept SVG, and the publication
audit rejects checked-in binaries, so the PNG is never committed and does not
exist in development mode. The build fails if the rendered size differs from the
size declared in the page head.

The same `buildEnd` hook dynamically loads `.vitepress/llms.mts` to emit
`llms.txt` (the sidebar index) and `llms-full.txt` (home page plus sidebar pages).
Both are generated from Markdown at build time and are not checked in.

```bash
npm --prefix website ci
npm --prefix website run dev
npm --prefix website run build
npm --prefix website run preview
```

Edit pages in `content/`. Keep claims aligned with `docs/framework/capabilities.md`
and `docs/FRAMEWORK_SSOT.md`; link to detailed source guides instead of duplicating
their APIs. Every page needs an accurate title and description. Keep descriptions
under about 155 characters as a rough guide; search engines truncate by display
width and may rewrite snippets. Do not repeat the site name in a page title: VitePress
appends it to `<title>`, and `og:title` reuses that value. The home page emits
`SoftwareSourceCode` structured data from `.vitepress/config.mts`, using the home
page description, while guide and tutorial pages emit `TechArticle` and
`BreadcrumbList` structured data; when the license or main languages change, update
them to match the root README and `LICENSE`. VitePress checks
internal links during builds and generates static HTML, a local search index, and
`sitemap.xml`. The site uses the `/surfaceloom/` project prefix, including canonical
URLs, navigation, and assets. Update the hostname/base together if it moves.
The `public/` asset directory is excluded from page discovery so asset README
files are not compiled into documentation pages or listed in the sitemap.

The Pages workflow builds pull requests without deployment permissions. Pushes to
`main` build and deploy to the `github-pages` environment. Repository Settings →
Pages must use GitHub Actions as its source. A manual workflow dispatch can rebuild
the main branch. Only the generated `.vitepress/dist` directory is uploaded.

Search-engine ownership verification and sitemap submission are separate account
operations. This repository does not claim that deployment guarantees indexing.
The `google-site-verification` meta tag in `.vitepress/config.mts` is the public
ownership proof for this URL-prefix property; keep it after verification.
A project-level `robots.txt` cannot govern the hostname root; do not add one here
and assume it controls `leonevo1103.github.io/robots.txt`.

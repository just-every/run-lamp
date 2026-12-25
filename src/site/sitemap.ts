// The run site's /sitemap.xml: every page of the same build except the not-found page. It is a page of the site, not a file
// in public/, so an installation never serves it. rer writes it as sitemap.xml.html, which answers at /sitemap.xml.
export function sitemap(origin: string, pages: { path: string }[]): string {
  const urls = pages.filter(page => page.path !== '/404').map(page => `  <url><loc>${new URL(page.path, origin).href}</loc></url>`);
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, '</urlset>', ''].join('\n');
}

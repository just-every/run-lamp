// The default page's refresh (PAGE-014): every 30 seconds it asks whether a newer snapshot is published and, when one
// is, reads this page again and swaps each live part whose content changed: the status card's words, its time, what
// is happening now, the components with their states and bars, and the records after them. A part holding the
// reader's focus or an open mark's details waits for the next poll, so nothing moves under a reader.
(() => {
  if (!document.querySelector('[data-live]')) return;
  // Each label's Atom link keeps its address across renames and reordering.
  const resourceLabels = page => {
    const labels = new Map();
    for (const label of page.querySelectorAll('.footer-resources [data-resource-name]')) {
      const feed = label.nextElementSibling?.getAttribute('href');
      if (feed) labels.set(feed, label);
    }
    return labels;
  };
  let shownAt = document.querySelector('[data-generated-at] time')?.getAttribute('datetime');
  setInterval(async () => {
    try {
      const response = await fetch('/api/public/status', { headers: { Accept: 'application/json' } });
      if (!response.ok) return;
      const status = await response.json();
      if (!status.generatedAt || status.generatedAt === shownAt) return;
      const page = await fetch(location.pathname, { headers: { Accept: 'text/html' } });
      if (!page.ok) return;
      const next = new DOMParser().parseFromString(await page.text(), 'text/html');
      const banner = document.querySelector('[data-live-banner]'), freshBanner = next.querySelector('[data-live-banner]');
      if (banner && freshBanner) banner.className = freshBanner.className;
      let complete = true;
      for (const part of document.querySelectorAll('[data-live]')) {
        const fresh = next.querySelector(`[data-live="${part.getAttribute('data-live')}"]`);
        if (!fresh) continue;
        if (part.innerHTML !== fresh.innerHTML) {
          if ((part.contains(document.activeElement) && document.activeElement !== document.body) || part.querySelector('.mark-pop')) { complete = false; continue; }
          part.replaceChildren(...[...fresh.childNodes].map(node => document.importNode(node, true)));
        }
        if (part.dataset.live === 'components') {
          // Keep the disclosure, its links and the reader's focus in place.
          const names = resourceLabels(next);
          for (const [feed, label] of resourceLabels(document)) {
            const name = names.get(feed)?.textContent;
            if (name !== undefined && name !== label.textContent) label.textContent = name;
          }
        }
      }
      if (complete) shownAt = status.generatedAt;
    } catch {
      // The page keeps the content it has and says when that was generated.
    }
  }, 30000);
})();

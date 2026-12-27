
// The details of a bar's mark: shown on hover or keyboard focus, and on a tap on touch screens, where a tap anywhere on
// or near a bar picks the mark under the finger and the finger can slide along it. While open it sits right after its
// bar's end labels, so Tab moves from a focused mark into its notice links; closed, it leaves the page as it was
// published. It opens below the bar's end labels and scrolls into view whole when the window is short; a mark's title,
// which reads the same words with scripts off, goes once its own details open.
// Arrow keys, Home and End move along a bar; Escape and × close it. Listeners sit on the document, so bars a live
// refresh replaces keep working.
(() => {
  if (!document.querySelector('[data-mark-bar]')) return;
  const pop = document.createElement('div');
  pop.className = 'mark-pop';
  pop.id = 'mark-pop';
  let active = null, pinned = false, leaveTimer = 0, refocusing = false, touching = false, touched = '';
  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  // The mark an event points at: the mark itself, or on a bar's gaps and touch margin the mark under the pointer.
  const markOf = (target, x) => {
    if (!(target instanceof Element)) return null;
    const mark = target.closest('[data-mark-bar] > *');
    const bar = mark ? null : target.closest('[data-mark-bar]');
    if (mark || !bar || x === undefined) return mark;
    let nearest = null, distance = Infinity;
    for (const each of bar.children) {
      const box = each.getBoundingClientRect(), away = Math.abs(box.left + box.width / 2 - x);
      if (away < distance) { nearest = each; distance = away; }
    }
    return nearest;
  };
  const reset = bar => {
    if (bar.hasAttribute('aria-hidden')) return;
    for (const mark of bar.querySelectorAll('[tabindex]')) mark.removeAttribute('tabindex');
    bar.lastElementChild?.setAttribute('tabindex', '0');
  };
  const hide = () => {
    clearTimeout(leaveTimer);
    if (active) {
      active.classList.remove('is-active');
      if (!active.parentElement.contains(document.activeElement)) reset(active.parentElement);
    }
    active = null;
    pinned = false;
    pop.remove();
  };
  // Closing from inside the details hands focus back to the mark they described.
  const refocus = () => {
    const mark = active;
    hide();
    if (!mark?.isConnected) return;
    if (mark.parentElement.hasAttribute('aria-hidden')) {
      mark.closest('details')?.querySelector('summary')?.focus();
      return;
    }
    for (const other of mark.parentElement.querySelectorAll('[tabindex]')) other.tabIndex = -1;
    mark.tabIndex = 0;
    refocusing = true;
    mark.focus();
    refocusing = false;
  };
  const noticeMeta = (opened, elapsed, facts) => {
    const meta = element('dl', 'mark-pop-meta');
    const field = (label, value, instant) => {
      const row = element('div');
      const content = element('dd');
      if (instant) {
        const time = element('time', '', value);
        time.dateTime = instant;
        content.append(time);
      } else content.textContent = value;
      row.append(element('dt', '', label), content);
      meta.append(row);
    };
    field('Opened', opened, facts.openedAt);
    field(facts.endLabel, facts.end, facts.until);
    field('Incident duration', elapsed);
    field('Peak impact', facts.peak);
    return meta;
  };
  const fill = mark => {
    // A long list may be scrolled past its heading. Start the newly selected period at the top.
    pop.scrollTop = 0;
    pop.replaceChildren();
    const close = element('button', 'mark-pop-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close details');
    const detail = element('p', 'mark-pop-detail');
    const swatch = element('i', 'key-swatch');
    swatch.style.backgroundColor = getComputedStyle(mark).backgroundColor;
    // A template's day summary can itself contain a semicolon before its worst state.
    const label = mark.getAttribute('aria-label') || mark.title || document.getElementById(
      mark.getAttribute('aria-labelledby') || 'p' + (Array.prototype.indexOf.call(mark.parentElement.children, mark) + 1)
    ).textContent;
    const split = label.indexOf(': ');
    const period = label.slice(0, split);
    const component = mark.parentElement.dataset.markBar;
    const day = label.slice(split + 2).split(/; \d+ notices?: /, 1)[0];
    const [summary, recorded = mark.getAttribute('aria-description'), guide] = day.split('\n');
    detail.append(swatch, document.createTextNode(summary));
    pop.append(close, element('p', 'mark-pop-period', component ? period + ' · ' + component : period));
    if (recorded) pop.append(element('strong', 'mark-pop-times', recorded));
    pop.append(detail);
    const notices = mark.dataset.notices ? JSON.parse(mark.dataset.notices) : [];
    if (mark.matches('.no-data, .none')) return;
    if (!notices.length) {
      pop.append(element('p', 'mark-pop-none', 'No visible notices for this period.'));
      return;
    }
    if (guide) pop.append(element('p', 'mark-pop-guide', guide + '.'));
    const list = element('ul');
    for (const [reference, title, opened, elapsed, facts] of notices.slice(0, 5)) {
      const item = element('li');
      const link = element('a', '', title);
      link.href = '/incidents/' + encodeURIComponent(reference);
      item.append(link);
      // A tab kept open across a release can receive old markup. Never replay the old state-duration sentence.
      if (facts) item.append(noticeMeta(opened, elapsed, facts));
      list.append(item);
    }
    pop.append(list);
    if (notices.length > 5) {
      const more = element('a', 'mark-pop-more', (notices.length - 5) + ' more in History');
      more.href = '/history';
      pop.append(more);
    }
  };
  const place = (mark, reveal) => {
    const bar = mark.parentElement, host = bar.parentElement;
    const ends = bar.nextElementSibling?.classList.contains('bar-ends') ? bar.nextElementSibling : bar;
    host.classList.add('mark-host');
    if (pop.previousElementSibling !== ends) ends.after(pop);
    pop.style.left = '0px';
    // Always below the end labels: above the bar sits its name and the key, which the panel must never cover.
    // A centred heatmap cell already has a gap. Extra space there leads the mouse into the next row.
    const gap = bar.offsetHeight > mark.offsetHeight ? 0 : 6;
    pop.style.top = (ends.offsetTop + ends.offsetHeight + gap) + 'px';
    const hostBox = host.getBoundingClientRect(), markBox = mark.getBoundingClientRect();
    // A narrow template column can be much smaller than the panel. Keep both edges inside the viewport.
    const centre = markBox.left + markBox.width / 2;
    const left = Math.max(hostBox.left, Math.min(hostBox.right - pop.offsetWidth, centre - pop.offsetWidth / 2));
    pop.style.left = (Math.max(8, Math.min(document.documentElement.clientWidth - pop.offsetWidth - 8, left)) - hostBox.left) + 'px';
    // The visible part of a phone's page can be smaller than window.innerHeight.
    if (reveal) pop.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  };
  const show = (mark, pin) => {
    clearTimeout(leaveTimer);
    if (active !== mark) {
      if (active) active.classList.remove('is-active');
      if (active && active.parentElement !== mark.parentElement) reset(active.parentElement);
      active = mark;
      mark.classList.add('is-active');
      if (!mark.parentElement.hasAttribute('aria-hidden')) {
        // A quiet list item's native title is its accessible name. Preserve it when the panel takes over.
        if (mark.title && !mark.hasAttribute('aria-label')) mark.setAttribute('aria-label', mark.title);
        mark.removeAttribute('title');
        for (const other of mark.parentElement.querySelectorAll('[tabindex]')) other.tabIndex = -1;
        mark.tabIndex = 0;
      }
      fill(mark);
    }
    pinned = pinned || pin;
    // Keep the bar still while the finger is choosing a day.
    place(mark, !touching);
  };
  const within = target => active && target instanceof Node && (active.parentElement.parentElement.contains(target) || pop.contains(target));
  // Scrolling or expanding a component can move a bar under a stationary pointer. Only follow a moving mouse.
  document.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || pinned) return;
    // Leave the space between heatmap cells clear for the mouse to reach the panel beneath a row.
    const mark = markOf(event.target);
    if (mark && active !== mark) show(mark, false);
    else if (active) {
      clearTimeout(leaveTimer);
      if (!within(event.target)) leaveTimer = setTimeout(hide, 200);
    }
  });
  document.addEventListener('pointerdown', event => {
    touched = '';
    if (event.pointerType === 'mouse' || !(event.target instanceof Element)) return;
    // Touch targeting can snap to the bar's tab stop several days away. Use the finger's position, as on a slide.
    const mark = markOf(event.target.closest('[data-mark-bar]'), event.clientX);
    if (!mark) return;
    event.preventDefault(); // Don't let a synthetic mouse press focus the snapped-to day.
    touching = true;
    touched = pinned && active === mark ? 'close' : 'open';
    show(mark, true);
  });
  document.addEventListener('pointermove', event => {
    if (!touching || !active) return;
    const mark = markOf(active.parentElement, event.clientX);
    if (mark && mark !== active) { touched = 'open'; show(mark, true); }
  });
  document.addEventListener('pointercancel', () => {
    if (!touching) return;
    // A vertical page scroll that began on a bar isn't a selection.
    touching = false;
    touched = '';
    hide();
  });
  document.addEventListener('pointerup', () => {
    if (!touching) return;
    touching = false;
    // A slide ends without a click. Reveal its final mark just as for a tap.
    if (touched === 'close') hide();
    else if (active) {
      active.focus({ preventScroll: true });
      place(active, true);
    }
  });
  document.addEventListener('click', event => {
    // Revealing the panel can move a link or close button under the tap's synthetic click.
    if (touched && event.detail) { touched = ''; event.preventDefault(); return; }
    if (event.target instanceof Element && event.target.closest('.mark-pop-close')) { refocus(); return; }
    if (pop.contains(event.target)) return;
    const mark = markOf(event.target, event.clientX);
    if (!mark) { if (active) hide(); return; }
    if (pinned && active === mark) hide();
    else { pinned = false; show(mark, true); }
  });
  document.addEventListener('focusin', event => {
    const mark = markOf(event.target);
    if (mark && active !== mark && !refocusing) show(mark, pinned);
    else if (!mark && active && !within(event.target)) hide();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') { if (active) refocus(); return; }
    const mark = markOf(event.target);
    if (!mark) return;
    const marks = [...mark.parentElement.children];
    const index = marks.indexOf(mark);
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); show(mark, true); return; }
    const next = event.key === 'ArrowLeft' ? marks[index - 1] : event.key === 'ArrowRight' ? marks[index + 1]
      : event.key === 'Home' ? marks[0] : event.key === 'End' ? marks[marks.length - 1] : undefined;
    if (!next) return;
    event.preventDefault();
    next.tabIndex = 0;
    next.focus();
  });
  window.addEventListener('resize', () => {
    // A phone-only bar can disappear on rotation. Release its pinned details so other marks still respond.
    if (active?.getClientRects().length) place(active, false);
    else if (active) hide();
  });
})();

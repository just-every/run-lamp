
// The details of a bar's mark: shown on hover or keyboard focus, and on a tap on touch screens, where a tap anywhere on
// or near a bar picks the mark under the finger and the finger can slide along it. While open it sits right after its
// bar's end labels, so Tab moves from a focused mark into its notice links; closed, it leaves the page as it was
// published. It opens below the bar, or above when only that fits, and a tapped or keyboard-opened panel scrolls into
// view whole. Arrow keys, Home and End move along a bar; Escape and × close it. Listeners sit on the document, so bars
// a live refresh replaces keep working.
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
    const mark = target.closest('[data-mark-bar] > [role="listitem"]');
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
    for (const other of mark.parentElement.querySelectorAll('[tabindex]')) other.tabIndex = -1;
    mark.tabIndex = 0;
    refocusing = true;
    mark.focus();
    refocusing = false;
  };
  const fill = mark => {
    pop.replaceChildren();
    const close = element('button', 'mark-pop-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close details');
    const detail = element('p', 'mark-pop-detail');
    const swatch = element('i', 'key-swatch ' + (['good', 'minor', 'major', 'no-data'].find(tone => mark.classList.contains(tone)) || ''));
    // The label reads "<period>: <detail>[; <n> notices: <titles>]"; a period holds no ": " and a detail no "; ".
    const label = mark.getAttribute('aria-label') || '';
    const split = label.indexOf(': ');
    detail.append(swatch, document.createTextNode(label.slice(split + 2).split('; ')[0]));
    pop.append(close, element('p', 'mark-pop-period', label.slice(0, split)), detail);
    const notices = mark.dataset.notices ? JSON.parse(mark.dataset.notices) : [];
    if (mark.classList.contains('no-data')) return;
    if (!notices.length) {
      pop.append(element('p', 'mark-pop-none', mark.classList.contains('good') ? 'Nothing was reported.' : 'No notice was published for this period.'));
      return;
    }
    const list = element('ul');
    for (const [reference, title, opened, happened] of notices.slice(0, 5)) {
      const item = element('li');
      const link = element('a', '', title);
      link.href = '/incidents/' + encodeURIComponent(reference);
      item.append(link, element('span', 'mark-pop-meta', opened + ' · ' + happened));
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
    // Below the end labels, never over them; above the bar when only that fits on screen.
    const below = ends.offsetTop + ends.offsetHeight + 6, above = bar.offsetTop - pop.offsetHeight - 8;
    const barBox = bar.getBoundingClientRect(), room = window.innerHeight - 8;
    const fitsBelow = barBox.bottom + (below - bar.offsetTop - bar.offsetHeight) + pop.offsetHeight <= room;
    const fitsAbove = barBox.top - pop.offsetHeight - 8 >= 8;
    pop.style.top = (!fitsBelow && fitsAbove ? above : below) + 'px';
    const hostBox = host.getBoundingClientRect(), markBox = mark.getBoundingClientRect();
    const centre = markBox.left - hostBox.left + markBox.width / 2;
    pop.style.left = Math.max(0, Math.min(host.clientWidth - pop.offsetWidth, centre - pop.offsetWidth / 2)) + 'px';
    if (!reveal) return;
    // A tapped or keyboard-opened panel that fits neither way scrolls into view whole, keeping its bar on screen.
    const popBox = pop.getBoundingClientRect();
    const short = popBox.bottom - room;
    if (short > 0) window.scrollBy({ top: Math.min(short, Math.max(0, barBox.top - 8)), behavior: 'instant' });
    else if (popBox.top < 8) window.scrollBy({ top: popBox.top - 8, behavior: 'instant' });
  };
  const show = (mark, pin) => {
    clearTimeout(leaveTimer);
    if (active !== mark) {
      if (active) active.classList.remove('is-active');
      if (active && active.parentElement !== mark.parentElement) reset(active.parentElement);
      active = mark;
      mark.classList.add('is-active');
      for (const other of mark.parentElement.querySelectorAll('[tabindex]')) other.tabIndex = -1;
      mark.tabIndex = 0;
      fill(mark);
    }
    pinned = pinned || pin;
    place(mark, pin);
  };
  const within = target => active && target instanceof Node && (active.parentElement.parentElement.contains(target) || pop.contains(target));
  document.addEventListener('pointerover', event => {
    if (event.pointerType !== 'mouse') return;
    const mark = markOf(event.target);
    if (mark && !pinned) show(mark, false);
    else if (active && !pinned) {
      clearTimeout(leaveTimer);
      if (!within(event.target)) leaveTimer = setTimeout(hide, 200);
    }
  });
  document.addEventListener('pointerdown', event => {
    const mark = markOf(event.target, event.clientX);
    if (!mark || event.pointerType === 'mouse') return;
    touching = true;
    touched = pinned && active === mark ? 'close' : 'open';
    show(mark, true);
  });
  document.addEventListener('pointermove', event => {
    if (!touching || !active) return;
    const mark = markOf(active.parentElement, event.clientX);
    if (mark && mark !== active) { touched = 'open'; show(mark, true); }
  });
  for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => { touching = false; });
  document.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('.mark-pop-close')) { refocus(); return; }
    if (pop.contains(event.target)) return;
    const mark = markOf(event.target, event.clientX);
    if (touched) {
      const close = touched === 'close';
      touched = '';
      if (close) hide();
      return;
    }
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
  window.addEventListener('resize', () => { if (active?.isConnected) place(active, false); else if (active) hide(); });
})();

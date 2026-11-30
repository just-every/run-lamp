
// The details of a bar's mark: shown on hover or keyboard focus, and on a tap on touch screens. It sits right after the
// bar, so Tab moves from a focused mark into its notice links; on a touch screen a finger can slide along the bar. Arrow keys, Home and End move along a bar; Escape closes.
(() => {
  const bars = document.querySelectorAll('[data-mark-bar]');
  if (!bars.length) return;
  const pop = document.createElement('div');
  pop.className = 'mark-pop';
  pop.id = 'mark-pop';
  pop.hidden = true;
  let active = null, pinned = false, leaveTimer = 0, refocusing = false;
  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const hide = () => {
    clearTimeout(leaveTimer);
    if (active) active.classList.remove('is-active');
    active = null;
    pinned = false;
    pop.hidden = true;
  };
  const fill = mark => {
    pop.replaceChildren();
    const close = element('button', 'mark-pop-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close details');
    close.addEventListener('click', event => {
      event.stopPropagation();
      const mark = active;
      hide();
      refocusing = true;
      mark?.focus();
      refocusing = false;
    });
    const detail = element('p', 'mark-pop-detail');
    const swatch = element('i', 'key-swatch ' + (['good', 'minor', 'major', 'no-data'].find(tone => mark.classList.contains(tone)) || ''));
    // The label reads "<period>: <detail>[; <n> notices: <titles>]"; periods and details hold no ": " or "; " of their own.
    const label = mark.getAttribute('aria-label') || '';
    const split = label.indexOf(': ');
    detail.append(swatch, document.createTextNode(label.slice(split + 2).split('; ')[0]));
    pop.append(close, element('p', 'mark-pop-period', label.slice(0, split)), detail);
    const notices = mark.dataset.notices ? JSON.parse(mark.dataset.notices) : [];
    if (!notices.length) {
      pop.append(element('p', 'mark-pop-none', mark.classList.contains('good') || mark.classList.contains('no-data') ? 'Nothing was reported.' : 'No notice was published for this period.'));
      return;
    }
    const list = element('ul');
    for (const [reference, title, opened, lasted, impact] of notices.slice(0, 5)) {
      const item = element('li');
      const link = element('a', '', title);
      link.href = '/incidents/' + encodeURIComponent(reference);
      item.append(link, element('span', 'mark-pop-meta', opened + ' · ' + lasted + ' · ' + impact));
      list.append(item);
    }
    pop.append(list);
    if (notices.length > 5) {
      const more = element('a', 'mark-pop-more', (notices.length - 5) + ' more in History');
      more.href = '/history';
      pop.append(more);
    }
  };
  const place = mark => {
    const host = mark.parentElement.parentElement;
    host.classList.add('mark-host');
    if (pop.parentElement !== host || pop.previousElementSibling !== mark.parentElement) mark.parentElement.after(pop);
    pop.style.left = '0px';
    pop.style.top = (mark.parentElement.offsetTop + mark.parentElement.offsetHeight + 8) + 'px';
    const hostBox = host.getBoundingClientRect(), markBox = mark.getBoundingClientRect();
    const centre = markBox.left - hostBox.left + markBox.width / 2;
    pop.style.left = Math.max(0, Math.min(host.clientWidth - pop.offsetWidth, centre - pop.offsetWidth / 2)) + 'px';
  };
  const show = (mark, pin) => {
    clearTimeout(leaveTimer);
    if (active !== mark) {
      if (active) active.classList.remove('is-active');
      active = mark;
      mark.classList.add('is-active');
      for (const other of mark.parentElement.querySelectorAll('[tabindex]')) other.tabIndex = -1;
      mark.tabIndex = 0;
      fill(mark);
    }
    pinned = pinned || pin;
    pop.hidden = false;
    place(mark);
  };
  const markOf = target => target instanceof Element ? target.closest('[data-mark-bar] > [role="listitem"]') : null;
  for (const bar of bars) {
    const host = bar.parentElement;
    bar.addEventListener('pointerover', event => {
      const mark = markOf(event.target);
      if (mark && event.pointerType === 'mouse' && !pinned) show(mark, false);
    });
    host.addEventListener('pointerleave', event => {
      if (event.pointerType !== 'mouse' || pinned) return;
      leaveTimer = setTimeout(hide, 200);
    });
    host.addEventListener('pointerenter', () => clearTimeout(leaveTimer));
    // A finger lands on a mark and can slide along the bar; the details follow it and stay open after lifting.
    let touching = false, touched = false;
    bar.addEventListener('pointerdown', event => {
      const mark = markOf(event.target);
      if (!mark || event.pointerType === 'mouse') return;
      touching = touched = true;
      show(mark, true);
    });
    bar.addEventListener('pointermove', event => {
      if (!touching) return;
      const mark = markOf(document.elementFromPoint(event.clientX, event.clientY));
      if (mark && mark.parentElement === bar) show(mark, true);
    });
    for (const type of ['pointerup', 'pointercancel']) bar.addEventListener(type, () => { touching = false; });
    bar.addEventListener('click', event => {
      event.stopPropagation();
      if (touched) { touched = false; return; }
      const mark = markOf(event.target);
      if (!mark) return;
      if (pinned && active === mark) hide();
      else { pinned = false; show(mark, true); }
    });
    bar.addEventListener('focusin', event => {
      const mark = markOf(event.target);
      if (mark && active !== mark && !refocusing) show(mark, pinned);
    });
    host.addEventListener('focusout', event => {
      if (!host.contains(event.relatedTarget)) hide();
    });
    bar.addEventListener('keydown', event => {
      const mark = markOf(event.target);
      if (!mark) return;
      const marks = [...bar.children];
      const index = marks.indexOf(mark);
      const next = event.key === 'ArrowLeft' ? marks[index - 1] : event.key === 'ArrowRight' ? marks[index + 1]
        : event.key === 'Home' ? marks[0] : event.key === 'End' ? marks[marks.length - 1] : undefined;
      if (event.key === 'Escape') { hide(); return; }
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); show(mark, true); return; }
      if (!next) return;
      event.preventDefault();
      next.tabIndex = 0;
      next.focus();
    });
  }
  pop.addEventListener('click', event => event.stopPropagation());
  document.addEventListener('click', () => { if (active) hide(); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && active) hide(); });
  window.addEventListener('resize', () => { if (active) place(active); });
})();

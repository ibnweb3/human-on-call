// Motion for the chat screens. Each region is redrawn whole, so this compares what was there
// before with what is there now, and moves only what is new. Honors "reduce motion".
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const SPRING = 'cubic-bezier(.2, 1.25, .35, 1)';
const EASE = 'cubic-bezier(.2, .8, .2, 1)';

const move = (el, frames, duration, easing = EASE, delay = 0) =>
  !calm.matches && el?.animate(frames, { duration, easing, delay, fill: 'backwards' });
const rise = (el, delay) => move(el, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], 280, EASE, delay);

const POP_MS = 340;
const GLIDE_MS = 600;
const gliding = new WeakMap(); // region -> until when its list is still scrolling to the end
const born = new WeakMap(); // region -> when each new message arrived, so a redraw doesn't cut its pop short

const find = (el, sel) => el.querySelector(sel);
const near = (list) => list.scrollHeight - list.scrollTop - list.clientHeight < 40;

export function snapshot(el) {
  const list = find(el, '[data-chat]');
  return {
    screen: el.firstElementChild?.className,
    title: find(el, '.rail h2')?.textContent,
    offer: Boolean(find(el, '.offer')),
    list: list && {
      count: list.querySelectorAll('li:not(.is-typing)').length,
      typing: Boolean(find(list, '.is-typing')),
      top: list.scrollTop,
      atEnd: near(list) || performance.now() < (gliding.get(el) ?? 0),
    },
  };
}

export function animate(el, before) {
  const list = find(el, '[data-chat]');
  const changed = before.screen !== el.firstElementChild?.className;
  if (changed && before.screen !== undefined) {
    [...el.children].forEach((child) => move(child, [{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], 260));
  }
  if (find(el, '.offer') && !before.offer) rise(find(el, '.offer'), 160);
  const rail = find(el, '.rail');
  if (rail && !changed && find(rail, 'h2')?.textContent !== before.title) [...rail.children].forEach((child, i) => rise(child, i * 35));

  if (!list) return;
  if (!before.list) { list.scrollTop = list.scrollHeight; return; }
  const items = [...list.querySelectorAll('li:not(.is-typing)')];
  const fresh = items.slice(before.list.count);
  const now = performance.now();
  const arrivals = (born.get(el) ?? []).filter((a) => now - a.at < POP_MS && a.index < before.list.count);
  fresh.forEach((_, i) => arrivals.push({ index: before.list.count + i, at: now }));
  born.set(el, arrivals);
  const dots = !before.list.typing && find(list, '.is-typing');
  list.scrollTop = before.list.top;
  // Stay where the reader scrolled to, unless something new came in.
  if (fresh.length || dots || before.list.atEnd) {
    list.scrollTo({ top: list.scrollHeight, behavior: calm.matches || !(fresh.length || dots) ? 'auto' : 'smooth' });
    if (fresh.length || dots) gliding.set(el, now + GLIDE_MS);
  }
  if (changed) return;
  const popping = arrivals.map(({ index, at }) => [items[index], now - at]);
  if (dots) popping.push([dots, 0]);
  for (const [item, age] of popping) {
    if (!item) continue;
    item.style.transformOrigin = item.classList.contains('own') ? '100% 100%' : '0 100%';
    const pop = move(item, [{ opacity: 0, transform: 'translateY(10px) scale(.86)' }, { opacity: 1, transform: 'none' }], POP_MS, SPRING);
    if (pop) pop.currentTime = age;
  }
}

/** A small jump when the amount earned goes up. */
export const bump = (el) => move(el, [{ transform: 'none' }, { transform: 'scale(1.12)' }, { transform: 'none' }], 320);

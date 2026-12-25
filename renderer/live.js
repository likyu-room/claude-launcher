'use strict';

const list = document.querySelector('#sessions');
const closeButton = document.querySelector('#close-live');
const slimButton = document.querySelector('#toggle-slim');
const letters = new Intl.Segmenter('ko', { granularity: 'grapheme' });
const notice = document.querySelector('#notice');
let noticeTimer;
const running = document.querySelector('#running');
const quick = document.querySelector('#quick');
const toggle = document.querySelector('#toggle-quick');
const pending = new Map();
let selectedDir;
let previous;
let openVersion = 0;
let saving = 0;
let slimVersion = 0;
let savingSlim = 0;
let reading = false;

closeButton.addEventListener('click', () => window.api.toggleLive());

function translateSlimButton(slim) {
  slimButton.title = slim ? t('펼치기') : t('얇게 접기');
  slimButton.setAttribute('aria-label', slimButton.title);
}

function setSlim(slim) {
  if (document.body.classList.contains('slim') === slim) return;
  const session = document.activeElement.closest('.session');
  document.body.classList.toggle('slim', slim);
  translateSlimButton(slim);
  slimButton.setAttribute('aria-expanded', String(!slim));
  if (slim && !session) list.scrollTop = 0;
  if (slim && session) session.querySelector('.session-focus').focus({ preventScroll: true });
  session?.scrollIntoView({ block: 'nearest' });
}

slimButton.addEventListener('mousedown', event => {
  if (document.activeElement.closest('.session')) event.preventDefault();
});

slimButton.addEventListener('click', async () => {
  const slim = !document.body.classList.contains('slim');
  const version = ++slimVersion;
  setSlim(slim);
  savingSlim++;
  try {
    await window.api.setSlim(slim);
  } catch {
    if (version === slimVersion) notify(t('사이드바 너비를 저장하지 못했습니다'));
  } finally {
    savingSlim--;
  }
});

function notify(message) {
  clearTimeout(noticeTimer);
  notice.textContent = message;
  noticeTimer = setTimeout(() => { notice.textContent = ''; }, message.length >= 25 ? 5000 : 2500);
}

window.api.onNotice(text => notify(text));

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function colorStrip(color) {
  const ns = 'http://www.w3.org/2000/svg';
  const strip = document.createElementNS(ns, 'svg');
  strip.classList.add('tab-color');
  strip.setAttribute('aria-hidden', 'true');
  const rect = document.createElementNS(ns, 'rect');
  rect.setAttribute('width', '100%');
  rect.setAttribute('height', '100%');
  rect.setAttribute('fill', color);
  strip.append(rect);
  return strip;
}

function firstTwo(title) {
  // my-shop 과 my-blog 처럼 앞이 같은 영어 이름은 단어 첫 글자로 구별한다(ms, mb)
  const words = title.match(/^([a-z])[a-z0-9]*[-_ ]+([a-z0-9])/i);
  if (words) return words[1] + words[2];
  let short = '';
  for (const { segment } of letters.segment(title)) {
    if (short) return short + segment;
    short = segment;
  }
  return short;
}

function sessionRow({ pid, dir, title, name, status, group, color, model, managed }) {
  const state = status === 'waiting' ? 'waiting' : status === 'busy' ? 'busy' : 'idle';
  const label = { waiting: t('답 기다림'), busy: t('작업 중'), idle: t('켜짐') }[state];
  const modelName = model || t('기본값');
  const modelLabel = t('모델: {name}', { name: modelName });
  const row = element('div', 'session ' + state, '');
  if (group) row.classList.add('grouped');
  if (!managed) row.classList.add('unmanaged');
  row.title = [title, name, label, modelLabel].filter(Boolean).join('\n');
  row.addEventListener('contextmenu', event => {
    event.preventDefault();
    window.api.sessionMenu(pid, true).catch(() => {});
  });

  const button = element('button', 'session-focus', '');
  button.dataset.pid = pid;
  button.setAttribute('aria-label', row.title.replaceAll('\n', ', '));
  const badge = element('span', 'session-state', '');
  badge.append(element('span', 'state-label', label), element('span', 'short-title', firstTwo(title)));
  button.append(element('strong', 'project-title', title), badge);
  button.addEventListener('click', async () => {
    try {
      if (await window.api.focusSession(pid, dir)) return;
    } catch {
      // 연결 오류도 같은 안내를 쓴다.
    }
    notify(t('탭으로 이동하지 못했습니다'));
  });
  const change = element('button', 'session-model', '');
  change.append(element('span', 'model-name', modelName));
  change.title = modelLabel + '\n' + t('모델 바꾸기');
  change.setAttribute('aria-label', change.title);
  change.addEventListener('click', () => window.api.sessionMenu(pid, false).catch(() => {}));

  const close = element('button', 'session-close', '×');
  close.title = t('끄기');
  close.setAttribute('aria-label', close.title);
  close.addEventListener('click', () => window.api.closeSession(pid).catch(() => {}));
  row.append(colorStrip(color), button, change, close);
  if (name) row.append(element('span', 'conversation', name));
  return row;
}

document.querySelector('#show-launcher').addEventListener('click', async () => {
  try {
    await window.api.showLauncher();
  } catch {
    notify(t('런처를 열지 못했습니다'));
  }
});

function setOpen(open) {
  toggle.setAttribute('aria-expanded', String(open));
  quick.hidden = !open;
}

toggle.addEventListener('click', async () => {
  const open = quick.hidden;
  const version = ++openVersion;
  setOpen(open);
  saving++;
  try {
    await window.api.setQuickOpen(open);
  } catch {
    if (version === openVersion) notify(t('접기 설정을 저장하지 못했습니다'));
  } finally {
    saving--;
  }
});

function select(button) {
  quick.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
  selectedDir = button.dataset.dir;
  button.setAttribute('aria-pressed', 'true');
}

// 얇게 접으면 고른 칸이 '켜기'로 바뀐다. 마우스가 떠나면 되돌려, 나중에 한 번 눌러 켜지는 일을 막는다
list.addEventListener('mouseleave', () => {
  if (!document.body.classList.contains('slim')) return;
  selectedDir = undefined;
  quick.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
});

function setLaunching(row, busy) {
  const button = row.querySelector('.launch');
  button.disabled = busy;
  row.querySelector('.quick-menu').disabled = busy;
  const label = busy ? t('켜는 중') : t('켜기');
  button.setAttribute('aria-label', busy ? label : button.title);
  button.replaceChildren(element('span', 'full-title', label), element('span', 'short-title', busy ? '…' : t('켜기')));
}

function markLaunching(dir, focus = false) {
  if (pending.has(dir)) return;
  const row = () => [...quick.children].find(node => node.dataset.dir === dir);
  const current = row();
  if (!current) return;
  if (focus) {
    const choose = current.querySelector('.choose');
    select(choose);
    choose.focus({ preventScroll: true });
  }
  setLaunching(current, true);

  function reset() {
    if (pending.get(dir) !== timer) return;
    clearTimeout(timer);
    pending.delete(dir);
    const target = row();
    if (target) setLaunching(target, false);
  }
  const timer = setTimeout(reset, 15000);
  pending.set(dir, timer);
  return reset;
}

window.api.onLaunching(dir => { markLaunching(dir); });

async function launch(dir) {
  const reset = markLaunching(dir, true);
  if (!reset) return;
  try {
    await window.api.launchFromList(dir);
    refresh();
  } catch {
    reset();
    notify(t('켜지 못했습니다'));
  }
}

function quickRow({ dir, title, favorite, color }) {
  const row = element('div', 'quick-row', '');
  row.dataset.dir = dir;
  const choose = element('button', 'choose', '');
  choose.dataset.dir = dir;
  choose.title = [title, dir].join('\n');
  choose.setAttribute('aria-pressed', String(selectedDir === dir));

  const star = element('button', 'quick-star' + (favorite ? ' on' : ''), favorite ? '★' : '☆');
  star.title = favorite ? t('즐겨찾기 해제') : t('즐겨찾기');
  star.setAttribute('aria-label', `${title} ${star.title}`);
  star.addEventListener('click', async () => {
    try {
      await window.api.setFavorite(dir, !favorite);
      notify(favorite ? t('즐겨찾기에서 뺐습니다') : t('즐겨찾기에 넣었습니다'));
    } catch {
      notify(t('즐겨찾기를 바꾸지 못했습니다'));
    }
    refresh();
  });
  choose.append(element('span', 'quick-title', title), element('span', 'short-title', firstTwo(title)));
  choose.addEventListener('click', () => select(choose));
  choose.addEventListener('dblclick', () => launch(dir));
  choose.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (event.repeat) return;
    if (selectedDir === dir) launch(dir);
    else select(choose);
  });

  const button = element('button', 'launch', '');
  button.title = t('{name} 켜기', { name: title });
  button.addEventListener('click', () => launch(dir));
  const menu = element('button', 'quick-menu', '▾');
  menu.title = t('켜는 방법 고르기');
  menu.setAttribute('aria-label', menu.title);
  function openMenu(event) {
    event.preventDefault();
    if (!pending.has(dir)) window.api.quickMenu(dir).catch(() => {});
  }
  menu.addEventListener('click', openMenu);
  row.addEventListener('contextmenu', openMenu);
  row.append(colorStrip(color), star, choose, button, menu);
  setLaunching(row, pending.has(dir));
  return row;
}

function renderRunning(items) {
  const content = document.createDocumentFragment();
  let lastGroup;
  for (const item of items) {
    if (item.group !== lastGroup) {
      lastGroup = item.group;
      const heading = element('h3', 'live-group', item.group || t('그룹 없음'));
      heading.title = heading.textContent;
      if (item.group) heading.prepend(colorStrip(item.color));
      content.append(heading);
    }
    content.append(sessionRow(item));
  }
  if (!items.length) {
    const empty = element('p', 'live-empty', '');
    empty.append(element('span', 'full-empty', t('켜진 프로젝트가 없습니다')), element('span', 'short-title', t('없음')));
    content.append(empty);
  }
  document.querySelector('#count').textContent = new Set(items.map(item => item.dir)).size; // 같은 프로젝트를 여러 탭으로 켜도 하나로 센다
  running.replaceChildren(content);
}

function visibleRows() {
  return [...list.querySelectorAll('.session-focus, #quick:not([hidden]) .choose')].filter(row => row.offsetWidth);
}

function rowButton(active) {
  return active.closest('.session, .quick-row')?.querySelector('.session-focus, .choose') || active;
}

function render(items) {
  const scroll = list.scrollTop;
  const active = document.activeElement;
  const chosen = rowButton(active);
  const index = visibleRows().indexOf(chosen);
  const dirs = new Set(items.quick.map(item => item.dir));
  for (const [dir, timer] of pending) {
    if (dirs.has(dir)) continue;
    clearTimeout(timer);
    pending.delete(dir);
  }
  if (!dirs.has(selectedDir)) selectedDir = undefined;
  renderRunning(items.running);
  quick.replaceChildren(...items.quick.map(quickRow));
  document.querySelector('#star-count').textContent = items.quick.filter(item => item.favorite).length;
  if (!items.quick.length) quick.append(element('p', 'live-empty', t('즐겨찾기에 넣으면 여기에 보입니다')));
  if (index >= 0) {
    const rows = visibleRows();
    const same = rows.find(row => chosen.dataset.pid
      ? row.dataset.pid === chosen.dataset.pid
      : row.dataset.dir === chosen.dataset.dir);
    const action = ['.session-model', '.session-close', '.quick-star', '.launch', '.quick-menu'].find(sel => active.matches(sel));
    const target = action && same?.parentElement.querySelector(action);
    const fallback = document.body.classList.contains('slim') ? slimButton : toggle;
    const next = target?.offsetWidth && !target.disabled ? target : same || rows[Math.min(index, rows.length - 1)] || fallback;
    next.focus({ preventScroll: true });
  }
  list.scrollTop = scroll;
  document.activeElement.closest('.session')?.scrollIntoView({ block: 'nearest' });
}

document.addEventListener('keydown', event => {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  const rows = visibleRows();
  if (!rows.length) return;
  event.preventDefault();
  const active = document.activeElement;
  const down = event.key === 'ArrowDown';
  const index = rows.indexOf(rowButton(active));
  let next = index < 0 ? (down ? 0 : rows.length - 1) : index + (down ? 1 : -1);
  if (active === toggle) next = running.querySelectorAll('.session').length - (down ? 0 : 1);
  const row = rows[Math.max(0, Math.min(next, rows.length - 1))];
  if (row.matches('.choose')) select(row);
  row.focus();
  row.closest('.session')?.scrollIntoView({ block: 'nearest' });
});

document.addEventListener('languagechange', () => {
  translateSlimButton(document.body.classList.contains('slim'));
  notice.textContent = '';
  if (previous) {
    const [running, quick] = JSON.parse(previous);
    render({ running, quick });
  } else {
    refresh();
  }
});

async function refresh() {
  if (reading || document.hidden) return; // 숨어 있는 동안에는 쉬고, 보이면 바로 읽는다
  reading = true;
  const version = openVersion;
  const widthVersion = slimVersion;
  const wasSavingSlim = savingSlim > 0;
  try {
    const items = await window.api.liveItems();
    // 누르고 있는 동안에는 줄과 버튼을 그대로 둔다.
    if (list.matches(':active')) return;
    if (!saving && version === openVersion) setOpen(items.quickOpen);
    if (!wasSavingSlim && !savingSlim && widthVersion === slimVersion) setSlim(Boolean(items.slim));
    const snapshot = JSON.stringify([items.running, items.quick]);
    if (snapshot === previous) return;
    render(items);
    previous = snapshot;
  } catch {
    if (previous === undefined) running.textContent = t('목록을 다시 읽는 중입니다');
  } finally {
    reading = false;
  }
}

refresh();
setInterval(refresh, 2000);
document.addEventListener('visibilitychange', refresh);

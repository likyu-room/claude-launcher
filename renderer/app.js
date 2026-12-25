const $ = (sel) => document.querySelector(sel);

const el = {
  grid: $('#grid'),
  groupNames: $('#group-names'),
  empty: $('#empty'),
  search: $('#search'),
  sort: $('#sort'),
  status: $('#status'),
  backdrop: $('#settings-backdrop'),
  rootsList: $('#roots-list'),
  terminal: $('#terminal'),
  claudeArgs: $('#claude-args'),
  remoteOnLaunch: $('#remote-on-launch'),
  closeOnLaunch: $('#close-on-launch'),
  newGroupDrop: $('#new-group-drop')
};

let settings = null;
let looks = [];
let projects = [];
let visible = [];
let selectedPath = null;
let hasCode = false;     // VS Code 가 깔려 있을 때만 카드에 버튼을 보여 준다
let running = [];        // [{ cwd, status }]
let runningKey = '';
// 정렬에 쓰는 최근 실행 기록. 실행할 때마다 카드가 맨 앞으로 튀지 않도록
// 새로고침(F5)·정렬 변경 때만 갱신한다.
let recentsForSort = {};
let dragging = null;     // 드래그 중인 프로젝트 경로
const focusTurn = {};    // { [경로]: 다음에 앞으로 가져올 세션 순번 } — 여러 개 켜져 있으면 번갈아 전환

// ── 데이터 ─────────────────────────────────
async function refresh() {
  if (!looks.length) {
    looks = await window.api.listLooks().catch(() => []);
    $('#look-cards').replaceChildren(...looks.map(lookCard), lookCard(null));
  }
  hasCode = await window.api.hasCode().catch(() => false);
  settings = await window.api.getSettings();
  recentsForSort = { ...settings.recents };
  el.sort.value = settings.sort;
  projects = await window.api.listProjects();
  running = await window.api.runningSessions();
  runningKey = JSON.stringify(running);
  render();
}

const titleOf = (p) => settings.titles[p.path] || p.name;
const groupOf = (p) => settings.groups[p.path] || '';

function sortProjects(list) {
  const mode = settings.sort;
  const fav = new Set(settings.favorites);
  return [...list].sort((a, b) => {
    // 즐겨찾기는 항상 위로
    const fa = fav.has(a.path), fb = fav.has(b.path);
    if (fa !== fb) return fa ? -1 : 1;

    if (mode === 'name') return titleOf(a).localeCompare(titleOf(b), 'ko');
    if (mode === 'modified') return b.mtime - a.mtime;
    const ra = recentsForSort[a.path] || 0;
    const rb = recentsForSort[b.path] || 0;
    if (ra !== rb) return rb - ra;
    return titleOf(a).localeCompare(titleOf(b), 'ko');
  });
}

function allSessionsOf(p) {
  const base = p.path.toLowerCase();
  return running.filter((s) => {
    const cwd = s.cwd.toLowerCase();
    return cwd === base || cwd.startsWith(base + '\\');
  });
}
// 터미널 탭이 있는 대화와, 웹에서 복사해 만든 대화처럼 탭 없이 뒤에서 켜진 대화를 나눈다.
// 뒤에서 켜진 것은 눌러도 갈 탭이 없지만, 켜져 있는 줄 모르고 지나치지 않게 카드에 따로 보여 준다
const sessionsOf = (p) => allSessionsOf(p).filter((s) => s.kind === 'interactive');
const hiddenSessionsOf = (p) => allSessionsOf(p).filter((s) => s.kind !== 'interactive');

// ── 렌더 ───────────────────────────────────
function render() {
  const q = el.search.value.trim().toLowerCase();
  const filtered = q
    ? projects.filter((p) => [titleOf(p), p.name, p.path, groupOf(p)].some((s) => s.toLowerCase().includes(q)))
    : projects;

  // 그룹 이름순으로 묶고(그룹 없음은 맨 뒤), 그룹 안에서는 기존 정렬을 유지한다 (sort 는 안정 정렬)
  const sorted = sortProjects(filtered).sort((a, b) => {
    const ga = groupOf(a), gb = groupOf(b);
    if (ga === gb) return 0;
    if (!ga || !gb) return ga ? -1 : 1;
    return ga.localeCompare(gb, 'ko');
  });

  const counts = {};
  for (const p of sorted) counts[groupOf(p)] = (counts[groupOf(p)] || 0) + 1;
  const showHeaders = Object.keys(counts).some(Boolean);

  const nodes = [];
  visible = [];
  let current = null;
  for (const p of sorted) {
    const g = groupOf(p);
    // 검색 중에는 접힌 그룹도 펼쳐서 보여 준다
    const collapsed = showHeaders && !q && settings.collapsed.includes(g);
    if (showHeaders && g !== current) {
      current = g;
      nodes.push(groupHeader(g, counts[g], collapsed));
    }
    if (collapsed) continue;
    nodes.push(card(p));
    visible.push(p);
  }
  if (!visible.some((p) => p.path === selectedPath)) selectedPath = visible[0]?.path ?? null;

  el.groupNames.replaceChildren(...[...new Set(Object.values(settings.groups))].map((name) => {
    const o = document.createElement('option');
    o.value = name;
    return o;
  }));

  el.newGroupDrop.classList.remove('naming');
  el.newGroupDrop.textContent = t('＋ 여기에 놓으면 새 그룹');

  el.grid.classList.toggle('compact', settings.compact);
  $('#compact').setAttribute('aria-pressed', String(settings.compact));
  const collapse = $('#collapse-all');
  collapse.disabled = !showHeaders || !!q;
  collapse.textContent = showHeaders && !q && sorted.every((p) => settings.collapsed.includes(groupOf(p)))
    ? t('모두 펼치기') : t('모두 접기');
  collapse.title = q ? t('검색 중에는 모든 그룹을 펼쳐 둡니다') : t('모든 그룹을 접거나 펼칩니다');
  $('#live-count').textContent = projects.filter((p) => sessionsOf(p).length).length;
  el.grid.replaceChildren(...nodes);
  el.grid.classList.toggle('hidden', nodes.length === 0);
  el.empty.classList.toggle('hidden', nodes.length > 0);

  renderStatus();
  updateSelection();
}

function renderStatus() {
  if (batchLaunching) return;
  if (!projects.length) {
    el.status.textContent = '';
    return;
  }
  const q = el.search.value.trim();
  el.status.textContent = visible.length === projects.length
    ? t('프로젝트 {count}개', { count: projects.length })
    : t('{view} {count}개 / 전체 {total}개', {
      view: q ? t('검색 결과') : t('펼친 프로젝트'), count: visible.length, total: projects.length
    });
}

function groupHeader(name, count, collapsed) {
  const h = document.createElement('div');
  h.className = 'group-header';
  h.dataset.group = name;

  const label = document.createElement('span');
  label.className = 'group-label';
  label.append(collapsed ? '▸' : '▾');
  const look = selectedLook(settings.look.id);
  if (look) {
    const index = name ? settings.groupColors[name] : null;
    const dot = document.createElement('span');
    dot.className = 'group-color';
    terminalStyle(dot, { backgroundColor: Number.isInteger(index)
      ? look.groupColors[index % look.groupColors.length] : look.noGroupColor });
    label.append(dot);
  }
  label.append(name || t('그룹 없음'));

  const c = document.createElement('span');
  c.className = 'count';
  c.textContent = count;

  h.append(label, c);
  h.addEventListener('click', () => toggleCollapse(name, h));
  dropTarget(h, (dirPath) => setGroup(dirPath, name));

  if (name) {
    const edit = document.createElement('button');
    edit.className = 'header-btn';
    edit.textContent = t('이름 바꾸기');
    edit.addEventListener('click', (e) => {
      e.stopPropagation();
      inlineInput(h, {
        value: name,
        placeholder: t('그룹 이름 (비우면 그룹 해제)'),
        onCommit: (v) => renameGroup(name, v)
      });
    });
    h.appendChild(edit);
  }
  return h;
}

function card(p) {
  const node = document.createElement('article');
  node.className = 'card';
  node.dataset.path = p.path;

  const sessions = sessionsOf(p);
  node.title = t('방향키로 이동 · Enter로 켜기 또는 그 탭으로 가기 · 끌어서 그룹 이동');

  const title = document.createElement('div');
  title.className = 'card-title';
  const name = document.createElement('span');
  name.textContent = titleOf(p);
  title.append(name);
  if (titleOf(p) !== p.name) {
    const folder = document.createElement('span');
    folder.className = 'card-folder';
    folder.textContent = p.name;
    title.append(folder);
  }
  title.title = [titleOf(p), p.path, p.branch && t('깃 브랜치: {branch}', { branch: p.branch }), p.tags.length && t('종류: {tags}', { tags: p.tags.join(', ') })].filter(Boolean).join('\n');

  const star = document.createElement('button');
  const isFav = settings.favorites.includes(p.path);
  star.className = 'star' + (isFav ? ' on' : '');
  star.textContent = isFav ? '★' : '☆';
  star.title = isFav ? t('즐겨찾기 해제') : t('즐겨찾기');
  star.setAttribute('aria-label', star.title);
  star.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleFavorite(p.path);
  });
  star.addEventListener('dblclick', (e) => e.stopPropagation());

  const meta = document.createElement('div');
  meta.className = 'card-meta';
  if (sessions.length) {
    const state = sessions.some((s) => s.status === 'waiting') ? 'waiting'
      : sessions.some((s) => s.status === 'busy') ? 'busy' : 'on';
    const label = { waiting: t('답 기다림'), busy: t('작업 중'), on: t('켜짐') }[state];
    const live = document.createElement('button');
    live.className = 'live ' + state;
    live.textContent = label + (sessions.length > 1 ? ' ×' + sessions.length : '');
    live.title = t('탭으로 가기 (Enter) · 여러 개면 누를 때마다 다음 탭으로 이동');
    live.addEventListener('click', (e) => {
      e.stopPropagation();
      focusRunning(p);
    });
    live.addEventListener('dblclick', (e) => e.stopPropagation());
    meta.appendChild(live);
  }
  const hidden = hiddenSessionsOf(p);
  if (hidden.length) {
    const back = tag('', 'hidden-live');
    const count = hidden.length;
    const detail = document.createElement('span');
    detail.textContent = t('창 없이 켜짐 {count}', { count });
    back.dataset.short = t('창 없이 {count}', { count });
    back.append(detail);
    back.title = [back.textContent, t('터미널 탭 없이 뒤에서 켜져 있는 대화입니다. 필요 없으면 웹의 대화 목록에서 끝내세요.'),
      ...hidden.map((s) => '· ' + (s.name || t('이름 없는 대화')))].join('\n');
    meta.appendChild(back);
  }
  const last = settings.recents[p.path];
  const recent = tag(last ? relativeTime(last) : t('기록 없음'), 'recent');
  recent.title = last ? t('최근 켠 때 · {time}', { time: new Date(last).toLocaleString(document.documentElement.lang) }) : t('최근 켠 기록이 없습니다');

  const actions = document.createElement('div');
  actions.className = 'card-actions';
  actions.appendChild(miniBtn(sessions.length ? t('하나 더') : t('켜기'), () => launch(p),
    t('새 대화로 켜기 (Ctrl+Enter)'), sessions.length ? '＋' : ''));
  const openMenu = () => window.api.launchMenu(p.path).catch(() => {});
  const menu = miniBtn('▾', openMenu, t('켜는 방법 고르기'));
  menu.setAttribute('aria-label', menu.title);
  actions.appendChild(menu);
  actions.appendChild(miniBtn(t('폴더'), () => window.api.reveal(p.path)));
  if (hasCode) actions.appendChild(miniBtn('VS Code', () => window.api.openInCode(p.path), 'VS Code', 'Code'));
  actions.appendChild(miniBtn(t('이름'), () => editTitle(p), t('이름 바꾸기 (F2)')));
  actions.appendChild(miniBtn(t('그룹'), () => inlineInput(actions, {
    value: settings.groups[p.path] || '',
    placeholder: t('그룹 이름 (비우면 해제)'),
    list: 'group-names',
    onCommit: (v) => setGroup(p.path, v)
  })));

  node.append(star, title, meta, recent, actions);
  node.addEventListener('focusin', () => {
    if (selectedPath !== p.path) select(p.path);
  });
  node.addEventListener('click', () => select(p.path));
  node.addEventListener('dblclick', () => openProject(p));
  node.addEventListener('contextmenu', (e) => {
    if (e.target.matches('input')) return;
    e.preventDefault();
    select(p.path);
    openMenu();
  });

  node.draggable = true;
  node.addEventListener('dragstart', (e) => {
    if (isEditing()) return e.preventDefault();
    dragging = p.path;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', p.path);
    node.classList.add('drag-source');
    document.body.classList.add('dragging');
  });
  node.addEventListener('dragend', endDrag);
  // 다른 카드 위에 놓으면 그 카드의 그룹으로 들어간다
  dropTarget(node, (dirPath) => setGroup(dirPath, groupOf(p)));
  return node;
}

function tag(text, cls) {
  const s = document.createElement('span');
  s.className = 'tag ' + cls;
  s.textContent = text;
  return s;
}

function miniBtn(label, onClick, hint = label, short = '') {
  const b = document.createElement('button');
  b.className = 'mini-btn';
  if (short) {
    const full = document.createElement('span');
    full.textContent = label;
    b.append(full);
    b.dataset.short = short;
    b.setAttribute('aria-label', label);
  } else {
    b.textContent = label;
  }
  b.title = hint;
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  b.addEventListener('dblclick', (e) => e.stopPropagation());
  return b;
}

function relativeTime(ts) {
  const min = Math.floor((Date.now() - ts) / 60000);
  if (min < 1) return t('방금');
  if (min < 60) return t('{min}분 전', { min });
  const hour = Math.floor(min / 60);
  if (hour < 24) return t('{hour}시간 전', { hour });
  return t('{days}일 전', { days: Math.floor(hour / 24) });
}

function cardNode(dirPath) {
  return [...el.grid.querySelectorAll('.card')].find((c) => c.dataset.path === dirPath);
}

function select(dirPath) {
  selectedPath = dirPath;
  updateSelection();
}

function updateSelection() {
  for (const c of el.grid.querySelectorAll('.card')) {
    c.classList.toggle('selected', c.dataset.path === selectedPath);
  }
  cardNode(selectedPath)?.scrollIntoView({ block: 'nearest' });
}

// 그룹 제목 줄 때문에 열 계산이 어긋나므로, 화면 위치로 위/아래 카드를 찾는다
function moveSelection(key) {
  const cards = [...el.grid.querySelectorAll('.card')];
  const i = cards.findIndex((c) => c.dataset.path === selectedPath);
  if (i < 0) return cards[0] && select(cards[0].dataset.path);

  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const next = cards[i + (key === 'ArrowRight' ? 1 : -1)];
    if (next) select(next.dataset.path);
    return;
  }
  const cur = cards[i].getBoundingClientRect();
  const down = key === 'ArrowDown';
  const rows = cards
    .map((c) => ({ c, r: c.getBoundingClientRect() }))
    .filter(({ r }) => (down ? r.top > cur.bottom - 1 : r.bottom < cur.top + 1));
  if (!rows.length) return;
  const rowTop = down ? Math.min(...rows.map((x) => x.r.top)) : Math.max(...rows.map((x) => x.r.top));
  const best = rows
    .filter(({ r }) => Math.abs(r.top - rowTop) < 2)
    .sort((a, b) => Math.abs(a.r.left - cur.left) - Math.abs(b.r.left - cur.left))[0];
  select(best.c.dataset.path);
}

// ── 인라인 입력 ────────────────────────────
// container 의 내용을 입력칸으로 바꾼다. Enter/포커스 이탈 = 저장, Esc = 취소.
function inlineInput(container, { value, placeholder, list, onCommit }) {
  const input = document.createElement('input');
  input.className = 'inline-input';
  input.value = value;
  input.placeholder = placeholder;
  if (list) input.setAttribute('list', list);

  let done = false;
  const commit = () => {
    if (done) return;
    done = true;
    onCommit(input.value.trim());
  };
  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('dblclick', (e) => e.stopPropagation());
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation(); // 전역 단축키(Enter 실행, 방향키 이동)와 겹치지 않게
    if (e.key === 'Enter') commit();
    if (e.key === 'Escape') { done = true; render(); }
  });
  container.replaceChildren(input);
  input.focus();
  input.select();
}

// ── 드래그 ─────────────────────────────────
function dropTarget(node, onDrop) {
  node.addEventListener('dragover', (e) => {
    if (!dragging) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    node.classList.add('drop-hover');
  });
  node.addEventListener('dragleave', (e) => {
    if (!node.contains(e.relatedTarget)) node.classList.remove('drop-hover');
  });
  node.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const dirPath = dragging;
    endDrag();
    if (dirPath) onDrop(dirPath);
  });
}

function endDrag() {
  dragging = null;
  document.body.classList.remove('dragging');
  for (const n of document.querySelectorAll('.drop-hover, .drag-source')) {
    n.classList.remove('drop-hover', 'drag-source');
  }
}

function askNewGroup(dirPath) {
  el.newGroupDrop.classList.add('naming');
  inlineInput(el.newGroupDrop, {
    value: '',
    placeholder: t('새 그룹 이름 입력 후 Enter (Esc 취소)'),
    list: 'group-names',
    onCommit: (v) => (v ? setGroup(dirPath, v) : render())
  });
}
dropTarget(el.newGroupDrop, askNewGroup);

// 드래그 중 목록 위·아래 가장자리에 가까이 가면 그쪽으로 자동 스크롤 (가장자리에 가까울수록 빠르게)
document.addEventListener('dragover', (e) => {
  if (!dragging || el.newGroupDrop.contains(e.target)) return;
  const r = el.grid.getBoundingClientRect();
  const edge = 70;
  if (e.clientY < r.top + edge) el.grid.scrollTop -= Math.min(40, (r.top + edge - e.clientY) / 2);
  else if (e.clientY > r.bottom - edge) el.grid.scrollTop += Math.min(40, (e.clientY - (r.bottom - edge)) / 2);
});

const isEditing = () => document.activeElement?.classList.contains('inline-input');

// ── 동작 ───────────────────────────────────
// 더블클릭·Enter: 이미 켜져 있으면 그 창으로 전환하고, 아니면 새로 실행한다
function openProject(p) {
  return sessionsOf(p).length ? focusRunning(p) : launch(p);
}

async function focusRunning(p) {
  select(p.path);
  const sessions = sessionsOf(p);
  if (!sessions.length) return launch(p);
  const i = (focusTurn[p.path] || 0) % sessions.length;
  focusTurn[p.path] = i + 1;
  const ok = await window.api.focusSession(sessions[i].pid, p.path);
  el.status.textContent = ok
    ? t('{name} 탭으로 갔습니다', { name: titleOf(p) }) + (sessions.length > 1 ? ` (${i + 1}/${sessions.length})` : '')
    : t("{name} 탭을 찾지 못했습니다. 카드의 '하나 더'로 새로 켤 수 있습니다", { name: titleOf(p) });
}

async function launch(p) {
  select(p.path);
  const node = cardNode(p.path);
  node?.classList.remove('launched');
  void node?.offsetWidth; // 애니메이션 재시작
  node?.classList.add('launched');

  const already = sessionsOf(p).length;
  const remote = settings.remoteOnLaunch;
  await window.api.launch([p.path], remote);
  settings = await window.api.getSettings();
  if (!isEditing()) render();
  el.status.textContent = already
    ? t('{name} 하나 더 켰습니다 (이미 {count}개 켜짐)', { name: titleOf(p), count: already })
    : remote ? t('{name} 원격으로 켰습니다', { name: titleOf(p) }) : t('{name} 켰습니다', { name: titleOf(p) });
}

async function save(patch) {
  settings = await window.api.setSettings(patch);
  render();
}

// 설정 맨 아래 정보
const aboutJump = $('#about-jump');
let appVersion;
function renderVersion() {
  if (appVersion === undefined) return;
  if (!appVersion) {
    $('#about-version').textContent = t('버전을 불러오지 못했습니다.');
    return;
  }
  const version = appVersion;
  aboutJump.textContent = $('#about-version').textContent = t('버전 {version}', { version });
  aboutJump.setAttribute('aria-label', t('버전 {version}, 정보로 이동', { version }));
  aboutJump.hidden = false;
}
window.api.about().then(({ version, links }) => {
  appVersion = version;
  renderVersion();
  $('#about-sponsor').hidden = !links.includes('sponsor');
  for (const button of document.querySelectorAll('#about [data-link]')) {
    const name = button.dataset.link;
    button.hidden = !links.includes(name);
    if (!button.hidden) button.addEventListener('click', () => window.api.openLink(name));
  }
}).catch(() => {
  appVersion = '';
  renderVersion();
});
aboutJump.addEventListener('click', () => {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  $('#about-title').focus({ preventScroll: true });
  $('#about').scrollIntoView({ block: 'start', behavior: reduce ? 'instant' : 'smooth' });
});

const aboutUpdate = $('#about-update');
const topUpdate = $('#apply-update');
const updateStatus = $('#update-status');
let readyVersion = '';

let updateState = 'idle';
let updateVersion = '';
function renderUpdate(state = updateState, version = updateVersion) {
  updateState = state;
  updateVersion = version;
  aboutUpdate.textContent = state === 'applying' ? t('적용하는 중')
    : state === 'ready' ? t('새 버전 {version} 적용', { version }) : t('업데이트 확인');
  if (!topUpdate.hidden) topUpdate.textContent = aboutUpdate.textContent;
  updateStatus.textContent = {
    idle: '',
    checking: t('업데이트를 확인하고 있습니다.'),
    applying: t('새 버전을 적용하고 있습니다.'),
    ready: t('새 버전 {version}을 다 받았습니다. 적용하면 런처가 다시 켜집니다.', { version }),
    failed: t('적용하지 못했습니다. 업데이트를 다시 확인하세요.'),
    latest: t('최신 버전입니다.'),
    downloading: version ? t('새 버전 {version}을 받고 있습니다.', { version }) : t('새 버전을 받고 있습니다.'),
    off: t('설치한 런처에서만 업데이트할 수 있습니다.'),
    error: t('확인하지 못했습니다. 인터넷 연결을 확인하세요.')
  }[state];
}

function showUpdate(version) {
  readyVersion = version;
  topUpdate.hidden = !version;
  topUpdate.disabled = aboutUpdate.disabled = false;
  aboutUpdate.className = version ? 'primary-btn' : 'ghost-btn';
  renderUpdate(version ? 'ready' : 'failed', version);
}
window.api.onUpdate(showUpdate);
window.api.updateVersion().then((version) => {
  if (version && !readyVersion) showUpdate(version);
}).catch(() => {});

async function applyUpdate() {
  topUpdate.disabled = aboutUpdate.disabled = true;
  renderUpdate('applying');
  try {
    await window.api.applyUpdate();
  } catch {
    showUpdate('');
  }
}
topUpdate.addEventListener('click', applyUpdate);
aboutUpdate.addEventListener('click', async () => {
  if (readyVersion) return applyUpdate();
  aboutUpdate.disabled = true;
  renderUpdate('checking');
  const { state, version } = await window.api.checkUpdate().catch(() => ({ state: 'error' }));
  // 확인하는 사이에 다운로드 완료 알림이 왔다면 적용 상태를 유지한다.
  if (readyVersion) return;
  if (state === 'ready') return showUpdate(version);
  aboutUpdate.disabled = false;
  renderUpdate(state, version);
});

// 사이드바에서 별표를 바꿨을 때
window.api.onFavorites((favorites) => {
  if (!settings) return;
  settings.favorites = favorites;
  if (!isEditing() && !dragging) render();
});

function toggleFavorite(dirPath) {
  const favorites = settings.favorites.includes(dirPath)
    ? settings.favorites.filter((f) => f !== dirPath)
    : [...settings.favorites, dirPath];
  return save({ favorites });
}

function editTitle(p) {
  const title = cardNode(p.path)?.querySelector('.card-title');
  if (!title) return;
  inlineInput(title, {
    value: titleOf(p),
    placeholder: t('{name} (비우면 폴더 이름)', { name: p.name }),
    onCommit: (v) => {
      const titles = { ...settings.titles };
      if (v && v !== p.name) titles[p.path] = v;
      else delete titles[p.path];
      return save({ titles });
    }
  });
}

function setGroup(dirPath, name) {
  const groups = { ...settings.groups };
  if (name) groups[dirPath] = name;
  else delete groups[dirPath];
  return save({ groups });
}

// 새 이름이 이미 있는 그룹이면 합쳐지고, 비우면 그룹이 해제된다
function renameGroup(from, to) {
  if (to === from) return render();
  const groups = {};
  for (const [p, g] of Object.entries(settings.groups)) {
    if (g !== from) groups[p] = g;
    else if (to) groups[p] = to;
  }
  const wasCollapsed = settings.collapsed.includes(from);
  const collapsed = settings.collapsed.filter((g) => g !== from && g !== to);
  if (wasCollapsed && to) collapsed.push(to);
  return save({ groups, collapsed });
}

// 접고 펼 때 누른 그룹 제목이 화면에서 같은 자리에 머물도록 스크롤을 맞춘다
async function toggleCollapse(name, header) {
  const before = header?.getBoundingClientRect().top;
  const collapsed = settings.collapsed.includes(name)
    ? settings.collapsed.filter((g) => g !== name)
    : [...settings.collapsed, name];
  await save({ collapsed });
  const h = [...el.grid.querySelectorAll('.group-header')].find((x) => x.dataset.group === name);
  if (h && before != null) el.grid.scrollTop += h.getBoundingClientRect().top - before;
}

function setAllCollapsed(collapse) {
  const names = [...new Set(projects.map(groupOf))];
  return save({ collapsed: collapse ? names : [] });
}

// 실행 중인 세션은 몇 초마다 확인하고, 바뀌었을 때만 다시 그린다
async function pollRunning() {
  if (!settings) return;
  const next = await window.api.runningSessions();
  const key = JSON.stringify(next);
  if (key === runningKey || isEditing() || dragging) return;
  running = next;
  runningKey = key;
  if (batch.open) syncBatch();
  render();
}
setInterval(pollRunning, 3000);

// ── 여러 개 켜기 ─────────────────────────────
const batch = $('#batch');
const batchList = $('#batch-list');
const batchRemote = $('#batch-remote');
const batchLaunch = $('#batch-launch');
let batchRows = [];
let batchOpening = false;
let batchLaunching = false;

function updateBatchCount() {
  const count = batchRows.filter(({ box }) => box.checked).length;
  batchLaunch.textContent = t('{count}개 켜기', { count });
  batchLaunch.disabled = !count;
}

// 카드가 다시 그려져도 목록은 그대로 두고 실행 상태만 반영한다.
function syncBatch() {
  for (const { p, box, state } of batchRows) {
    box.disabled = sessionsOf(p).length > 0;
    if (box.disabled) box.checked = false;
    state.hidden = !box.disabled;
  }
  updateBatchCount();
}

function addBatchSection(title, list, previous, checked = false) {
  if (!list.length) return;
  const heading = document.createElement('h3');
  heading.textContent = title;
  if (previous) {
    const all = document.createElement('button');
    all.className = 'secondary-btn';
    all.textContent = t('모두 선택');
    all.addEventListener('click', () => {
      for (const row of batchRows) {
        if (row.previous && !row.box.disabled) row.box.checked = true;
      }
      updateBatchCount();
    });
    heading.append(all);
  }
  batchList.append(heading);
  for (const p of list) {
    const row = document.createElement('label');
    row.className = 'batch-row';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = checked;
    const name = document.createElement('span');
    name.textContent = titleOf(p);
    if (name.textContent !== p.name) {
      const folder = document.createElement('span');
      folder.className = 'muted';
      folder.textContent = ` (${p.name})`;
      name.append(folder);
    }
    const state = document.createElement('small');
    state.textContent = t('이미 켜져 있음');
    row.append(box, name, state);
    batchList.append(row);
    batchRows.push({ p, box, state, previous });
  }
}

async function openBatch(button) {
  if (!settings || batchOpening || batchLaunching || batch.open) return;
  batchOpening = true;
  try {
    const last = new Set((await window.api.lastOpen()).map((path) => path.toLowerCase()));
    running = await window.api.runningSessions();
    const key = JSON.stringify(running);
    if (key !== runningKey && !isEditing()) {
      runningKey = key;
      render();
    }
    const previous = [], others = [];
    const seen = new Set();
    for (const p of sortProjects(projects)) {
      const path = p.path.toLowerCase();
      if (seen.has(path)) continue;
      seen.add(path);
      if (last.has(path)) previous.push(p);
      else others.push(p);
    }
    batchRows = [];
    batchList.replaceChildren();
    const restore = !projects.some((p) => sessionsOf(p).length);
    if (!previous.length) {
      const note = document.createElement('p');
      note.textContent = projects.length ? t('지난번에 켠 프로젝트가 없습니다') : t('표시할 프로젝트가 없습니다');
      batchList.append(note);
    }
    addBatchSection(t('지난번에 켠 프로젝트'), previous, true, restore);
    addBatchSection(t('다른 프로젝트'), others, false);
    syncBatch();
    batchRemote.checked = settings.remoteOnLaunch;
    batchResume.checked = settings.batchResume;
    button.focus(); // 대화상자가 닫히면 이 버튼으로 돌아온다.
    batch.showModal();
    batchList.scrollTop = 0;
    batchList.querySelector('input:enabled')?.focus();
  } catch {
    el.status.textContent = t('프로젝트가 켜져 있는지 확인하지 못했습니다');
  } finally {
    batchOpening = false;
  }
}

async function launchBatch() {
  if (!batch.open || batchLaunching || batchLaunch.disabled) return;
  const paths = batchRows.filter(({ box }) => box.checked).map(({ p }) => p.path);
  const remote = batchRemote.checked;
  batchLaunching = true;
  batch.close();
  el.status.textContent = t('{count}개를 켜는 중…', { count: paths.length });
  try {
    await window.api.launch(paths, remote, batchResume.checked);
    settings = await window.api.getSettings();
    if (!isEditing()) render();
    el.status.textContent = remote
      ? t('{count}개를 원격으로 켰습니다', { count: paths.length })
      : t('{count}개를 켰습니다', { count: paths.length });
  } catch {
    el.status.textContent = t('여러 프로젝트를 켜는 중 오류가 발생했습니다');
  } finally {
    batchLaunching = false;
  }
}

const batchResume = $('#batch-resume');
batchResume.addEventListener('change', () => window.api.setSettings({ batchResume: batchResume.checked }));
$('#open-batch').addEventListener('click', (e) => openBatch(e.currentTarget));
$('#compact').addEventListener('click', () => save({ compact: !settings.compact }));
$('#toggle-live').addEventListener('click', () => window.api.toggleLive());
$('#batch-cancel').addEventListener('click', () => batch.close());
batch.addEventListener('click', (e) => {
  if (e.target === batch) batch.close();
});
$('#batch-clear').addEventListener('click', () => {
  for (const { box } of batchRows) box.checked = false;
  updateBatchCount();
});
batchList.addEventListener('change', updateBatchCount);
batchLaunch.addEventListener('click', launchBatch);

// ── 처음 준비 ──────────────────────────────
const setup = $('#setup');
const sameFolder = (a, b) => a.toLowerCase() === b.toLowerCase();

function openSetup({ hasClaude, hasTerminal, folders }) {
  const list = $('#setup-list');
  const add = $('#setup-add');
  const later = $('#setup-later');
  const start = $('#setup-start');
  const error = $('#setup-error');
  let setupError = '';
  function showError(kind) {
    setupError = kind;
    error.textContent = kind === 'folder' ? t('폴더를 열지 못했습니다. 다시 골라 주세요.')
      : kind === 'save' ? t('설정을 저장하지 못했습니다. 다시 시도해 주세요.') : '';
  }
  const rows = [];
  $('#setup-warning').hidden = hasClaude;
  $('#setup-terminal').hidden = !hasTerminal;
  $('#setup-powershell').hidden = hasTerminal;
  function translateSetup() {
    showError(setupError);
    if (folders.length) $('#setup-hint').textContent = t('클로드 코드를 쓴 적이 있는 폴더를 찾았습니다.');
    for (const row of rows) {
      row.translate();
      row.updateUsage();
    }
  }
  translateSetup();
  document.addEventListener('languagechange', translateSetup);

  function updateButtons() {
    start.disabled = later.disabled || !rows.some((row) => row.check.checked);
  }

  function appendFolder({ path, kind, count }) {
    const item = $('#setup-row').content.firstElementChild.cloneNode(true);
    const translate = bindStaticText(item);
    const check = item.querySelector('input');
    const name = item.querySelector('label span');
    const usage = item.querySelector('.muted');
    const select = item.querySelector('select');
    name.textContent = path;
    name.id = 'setup-path-' + rows.length;
    select.setAttribute('aria-describedby', name.id);
    select.value = kind;
    function updateUsage() {
      usage.textContent = select.value === 'folder' && count != null ? t('프로젝트 {count}개에서 씀', { count }) : '';
    }
    updateUsage();
    select.addEventListener('change', updateUsage);
    rows.push({ path, check, select, translate, updateUsage });
    list.append(item);
    return check;
  }

  folders.forEach(appendFolder);
  list.addEventListener('change', updateButtons);
  updateButtons();
  add.addEventListener('click', async () => {
    showError('');
    add.disabled = later.disabled = start.disabled = true;
    try {
      const path = await window.api.pickFolder();
      if (!path) return;
      const existing = rows.find((row) => sameFolder(row.path, path));
      const check = existing ? existing.check : appendFolder({ path, kind: await window.api.folderKind(path) });
      check.checked = true;
      check.focus();
    } catch {
      showError('folder');
    } finally {
      add.disabled = later.disabled = false;
      updateButtons();
      if (document.activeElement === document.body || document.activeElement === setup) add.focus();
    }
  });

  async function finish(skip) {
    const choice = { roots: [], projects: [], decorate: !skip && hasTerminal && $('#setup-decorate').checked };
    if (!skip) {
      for (const { path, check, select } of rows) {
        if (check.checked) choice[select.value === 'project' ? 'projects' : 'roots'].push(path);
      }
    }
    showError('');
    const body = setup.querySelector('.settings-body');
    body.inert = later.disabled = start.disabled = true;
    let saved;
    try {
      saved = await window.api.finishSetup(choice);
    } catch {
      body.inert = later.disabled = false;
      updateButtons();
      showError('save');
      (skip ? later : start).focus();
      return;
    }
    document.removeEventListener('languagechange', translateSetup);
    setup.close();
    await refresh();
    if (saved.lookError) el.status.textContent = lookErrorText(saved.lookError);
  }
  later.addEventListener('click', () => finish(true));
  start.addEventListener('click', () => finish(false));
  setup.showModal();
}

// ── 설정 모달 ──────────────────────────────
function renderRoots() {
  function folderItem(root, key, index) {
    const li = document.createElement('li');
    const path = document.createElement('span');
    path.textContent = root;
    path.id = 'root-' + key + '-' + index;
    li.append(path);
    if (key === 'projects') {
      const note = document.createElement('small');
      note.className = 'muted';
      note.textContent = t('프로젝트 하나');
      li.append(note);
    }
    const rm = document.createElement('button');
    rm.className = 'remove';
    rm.textContent = '×';
    rm.title = t('빼기');
    rm.setAttribute('aria-label', t('빼기'));
    rm.setAttribute('aria-describedby', path.id);
    rm.addEventListener('click', async () => {
      settings = await window.api.setSettings({ [key]: settings[key].filter((r) => r !== root) });
      renderRoots();
      $('#add-root').focus();
      await refresh();
    });
    li.appendChild(rm);
    return li;
  }
  el.rootsList.replaceChildren(...['roots', 'projects'].flatMap((key) =>
    (settings[key] || []).map((root, index) => folderItem(root, key, index))));
}

// ── 터미널 모양 ───────────────────────────
const defaultLook = {
  id: null, font: '', weight: null, fontSize: null, padding: null, opacity: null, image: true, imageFile: ''
};
const ranges = document.querySelectorAll('#look-details input[type="range"]');
const lookError = $('#look-error');
let lastLookError;
function lookErrorText(problem) {
  if (!problem) return '';
  if (problem.type === 'missing') return t('윈도우 터미널 설정 파일을 찾지 못했습니다');
  if (problem.type === 'apply') return t('터미널 모양을 적용하지 못했습니다: {error}', { error: problem.message });
  return t('터미널 모양을 저장하지 못했습니다. 다시 시도해 주세요.');
}
let draftLook;
let pendingLook = Promise.resolve();

function selectedLook(id) {
  return looks.find((look) => look.id === id) || looks[0];
}

function lookCard(look) {
  const card = $('#look-card').content.firstElementChild.cloneNode(true);
  bindStaticText(card);
  card.querySelector('input').value = look?.id ?? '';
  card.querySelector('.look-caption span').textContent = look ? t(look.name) : t('꾸미지 않음');
  const preview = card.querySelector('.look-preview');
  if (!look) {
    preview.textContent = t('터미널 기본 설정');
    preview.classList.add('plain');
    return card;
  }

  const { scheme, groupColors } = look;
  terminalStyle(preview, { backgroundColor: scheme.background, color: scheme.foreground });
  terminalStyle(preview.querySelector('.preview-tabs'), { backgroundColor: look.tabRow.background });
  preview.querySelectorAll('i').forEach((tab, i) => {
    terminalStyle(tab, { backgroundColor: groupColors[i] });
  });
  preview.querySelectorAll('b').forEach((mark, i) => {
    terminalStyle(mark, { color: [scheme.blue, scheme.green, scheme.yellow][i] });
  });
  const image = preview.querySelector('img');
  terminalStyle(image, { opacity: look.imageOpacity });
  image.onerror = () => image.remove();
  image.src = '../looks/' + look.image;
  return card;
}

const DEFAULT_FONT = 'Sarasa Mono K';
let fonts = [];
const previewFonts = new Set();

function loadPreviewFont({ face, file, installed }) {
  if (installed !== false || !file || previewFonts.has(face)) return;
  const font = new FontFace(face, `url("../fonts/${encodeURIComponent(file)}")`);
  previewFonts.add(face);
  document.fonts.add(font);
  font.load().catch(() => {
    document.fonts.delete(font);
    previewFonts.delete(face);
  });
}

function fontOption(value, text, face) {
  const option = new Option(text, value);
  terminalStyle(option, { fontFamily: `"${face}"` });
  return option;
}

function weightLabel(weight) {
  if (weight <= 200) return t('아주 얇게');
  if (weight <= 300) return t('얇게');
  if (weight < 400) return t('조금 얇게');
  if (weight === 400) return t('보통');
  if (weight <= 500) return t('중간');
  if (weight <= 600) return t('조금 굵게');
  if (weight <= 700) return t('굵게');
  return t('아주 굵게');
}

function renderFonts() {
  const group = (label, hangul) => {
    const node = document.createElement('optgroup');
    node.label = label;
    node.append(...fonts.filter((f) => f.hangul === hangul && f.face !== DEFAULT_FONT).map((f) => fontOption(f.face, `${t(f.label)} · ${t(f.feel)}`, f.face)));
    return node;
  };
  const saved = draftLook.font === DEFAULT_FONT ? '' : draftLook.font;
  const select = $('#look-font');
  select.replaceChildren(fontOption('', t('Sarasa Mono K · 깔끔한 고딕 (기본값)'), DEFAULT_FONT));
  select.append(...[group(t('한글과 영어'), true), group(t('영어만 (한글은 다른 글꼴로 나옴)'), false)].filter((g) => g.children.length));
  // 예전에 직접 적어 둔 이름이 목록에 없어도 잃지 않는다
  if (saved && ![...select.options].some((o) => o.value === saved)) select.add(fontOption(saved, saved, saved));
  select.value = saved;
  const font = fonts.find((f) => f.face === (saved || DEFAULT_FONT));
  $('#font-intro').textContent = [font && t(font.intro) + t(font.pixel || ''), font?.installed === false && t('고르면 내 계정에 설치됩니다.')].filter(Boolean).join(' ');

  const weights = font?.weights || [];
  const target = draftLook.weight ?? 400;
  const weight = weights.length ? weights.reduce((best, w) =>
    Math.abs(w - target) < Math.abs(best - target) ? w : best) : target;
  const picker = $('#look-weight');
  picker.replaceChildren(...weights.map(w => new Option(weightLabel(w), w)));
  picker.value = String(weight);
  picker.disabled = weights.length <= 1;
  terminalStyle($('#font-preview'), { fontWeight: String(weight) });
}

function showRange(input, value) {
  const text = String(value) + (input.name === 'opacity' ? '%' : '');
  $(`output[for="${input.id}"]`).value = text;
  input.setAttribute('aria-valuetext', text);
}

function updateLookControls() {
  const look = selectedLook(draftLook.id);
  const inactive = el.terminal.value !== 'wt';
  $('#look-help').textContent = !look ? t('분위기 목록을 불러오지 못했습니다.')
    : inactive ? t('Windows Terminal을 선택하면 모양을 바꿀 수 있습니다.') : '';
  $('#look-options').disabled = $('#reset-look').disabled = inactive || !look;
  $('#look-details').disabled = inactive || !look || draftLook.id === '';
  if (!look) return;

  const id = draftLook.id === '' ? '' : look.id;
  for (const radio of document.querySelectorAll('#look-cards input')) {
    radio.checked = radio.value === id;
  }
  renderFonts();
  terminalStyle($('#font-preview'), {
    fontFamily: `"${draftLook.font || DEFAULT_FONT}", monospace`,
    fontSize: `${draftLook.fontSize ?? look.fontSize}pt`,
    color: look.scheme.foreground,
    backgroundColor: look.scheme.background
  });
  for (const input of ranges) {
    const value = draftLook[input.name] ?? look[input.name];
    // 기본 여백은 왼쪽부터 네 방향의 값을 표시하고, 조절하면 모두 같은 값이 된다.
    input.value = parseFloat(value);
    showRange(input, value);
  }
  $('#look-image').checked = draftLook.image;
  $('#look-file').textContent = draftLook.imageFile.split(/[\\/]/).pop() || t('분위기 그림');
  $('#look-file').title = draftLook.imageFile;
  $('#reset-image').disabled = !draftLook.imageFile;
}

// 연달아 바꾼 값도 입력 순서대로 저장하고, 앞선 응답으로 조절 중인 값을 덮지 않는다.
function saveAppearance(patch) {
  if (patch.look) {
    draftLook = { ...draftLook, ...patch.look };
    patch.look = draftLook;
  }
  updateLookControls();
  pendingLook = pendingLook.then(async () => {
    try {
      settings = await window.api.setSettings(patch);
      lastLookError = settings.lookError;
    } catch {
      lastLookError = { type: 'save' };
    }
    lookError.textContent = lookErrorText(lastLookError);
  });
}

$('#look-cards').addEventListener('change', (e) => {
  saveAppearance({ look: { ...defaultLook, id: e.target.value, font: draftLook.font, weight: draftLook.weight } });
});
$('#reset-look').addEventListener('click', () => saveAppearance({ look: defaultLook }));
$('#look-font').addEventListener('change', (e) => {
  saveAppearance({ look: { font: e.target.value, weight: null } });
});
$('#look-weight').addEventListener('change', (e) => {
  saveAppearance({ look: { weight: Number(e.target.value) } });
});
for (const input of ranges) {
  input.addEventListener('input', () => showRange(input, input.value));
  input.addEventListener('change', () => saveAppearance({ look: { [input.name]: input.valueAsNumber } }));
}
$('#look-image').addEventListener('change', (e) => {
  saveAppearance({ look: { image: e.target.checked } });
});
$('#pick-image').addEventListener('click', async () => {
  const imageFile = await window.api.pickImage();
  if (imageFile) saveAppearance({ look: { image: true, imageFile } });
});
$('#reset-image').addEventListener('click', () => {
  saveAppearance({ look: { image: true, imageFile: '' } });
});

function openSettings() {
  if (!settings) return;
  $('#theme').value = settings.theme;
  el.terminal.value = settings.terminal;
  el.claudeArgs.value = settings.claudeArgs;
  el.remoteOnLaunch.checked = settings.remoteOnLaunch;
  el.closeOnLaunch.checked = settings.closeOnLaunch;
  renderRoots();
  draftLook = { ...defaultLook, ...settings.look };
  lastLookError = null;
  lookError.textContent = '';
  updateLookControls();
  el.backdrop.showModal();
  el.backdrop.querySelector('.settings-body').scrollTop = 0;
  window.api.listFonts().then((list) => {
    fonts = list;
    fonts.forEach(loadPreviewFont);
    renderFonts();
  }).catch(() => {});
}

async function closeSettings() {
  $('#look-font').blur();
  $('#look-weight').blur();
  const previousError = lookError.textContent;
  await pendingLook;
  if (lookError.textContent && lookError.textContent !== previousError) return;
  el.backdrop.close();
  refresh();
}

// ── 이벤트 연결 ────────────────────────────
el.search.addEventListener('input', render);

el.sort.addEventListener('change', async () => {
  recentsForSort = { ...settings.recents };
  await save({ sort: el.sort.value });
});

$('#refresh').addEventListener('click', refresh);
$('#new-group').addEventListener('click', () => {
  if (!visible.some((p) => p.path === selectedPath)) {
    el.status.textContent = t('먼저 새 그룹에 넣을 프로젝트 카드를 클릭해 선택하세요');
    return;
  }
  askNewGroup(selectedPath);
});
$('#collapse-all').addEventListener('click', () => {
  const anyOpen = projects.some((p) => !settings.collapsed.includes(groupOf(p)));
  setAllCollapsed(anyOpen);
});
for (const select of document.querySelectorAll('.language-picker select')) {
  select.addEventListener('change', () => window.api.setSettings({ language: select.value }));
}

document.addEventListener('languagechange', () => {
  renderVersion();
  renderUpdate();
  if (!settings) return;
  const body = el.backdrop.querySelector('.settings-body');
  const scroll = body.scrollTop;
  $('#look-cards').replaceChildren(...looks.map(lookCard), lookCard(null));
  if (el.backdrop.open) {
    lookError.textContent = lookErrorText(lastLookError);
    renderRoots();
    updateLookControls();
    body.scrollTop = scroll;
  }
  render();
});

$('#theme').addEventListener('change', async (event) => {
  settings = await window.api.setSettings({ theme: event.target.value });
});
$('#open-settings').addEventListener('click', openSettings);
$('#empty-settings').addEventListener('click', openSettings);
$('#close-settings').addEventListener('click', closeSettings);
el.backdrop.addEventListener('cancel', (e) => {
  e.preventDefault();
  closeSettings();
});

el.backdrop.addEventListener('click', (e) => {
  if (e.target === el.backdrop) closeSettings();
});

$('#add-root').addEventListener('click', async () => {
  const picked = await window.api.pickFolder();
  if (!picked || [...settings.roots, ...(settings.projects || [])].some((path) => sameFolder(path, picked))) return;
  const key = await window.api.folderKind(picked) === 'project' ? 'projects' : 'roots';
  settings = await window.api.setSettings({ [key]: [...(settings[key] || []), picked] });
  renderRoots();
});

el.terminal.addEventListener('change', () => {
  saveAppearance({ terminal: el.terminal.value });
});

el.claudeArgs.addEventListener('change', async () => {
  settings = await window.api.setSettings({ claudeArgs: el.claudeArgs.value.trim() });
});

el.remoteOnLaunch.addEventListener('change', async () => {
  settings = await window.api.setSettings({ remoteOnLaunch: el.remoteOnLaunch.checked });
});

el.closeOnLaunch.addEventListener('change', async () => {
  settings = await window.api.setSettings({ closeOnLaunch: el.closeOnLaunch.checked });
});

document.addEventListener('keydown', (e) => {
  if (setup.open || !settings) {
    if (e.key === 'F5' || (e.ctrlKey && ['f', 'r'].includes(e.key))) e.preventDefault();
    return;
  }
  if (batch.open) {
    // Esc와 Space, 버튼의 Enter는 대화상자 기본 동작을 쓴다.
    if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') {
      e.preventDefault();
      launchBatch();
    }
    if (e.key === 'F5' || (e.ctrlKey && ['f', 'r'].includes(e.key))) e.preventDefault();
    return;
  }
  if (e.key === 'Enter' && !e.ctrlKey && e.target.matches('button, select')) {
    if (e.repeat) e.preventDefault();
    return;
  }
  if (el.backdrop.open) return;

  if (e.key === 'Escape') {
    if (el.search.value) { el.search.value = ''; render(); }
    return;
  }

  if (e.key === 'F5' || (e.ctrlKey && e.key === 'r')) { e.preventDefault(); refresh(); return; }
  if (e.ctrlKey && e.key === 'f') { e.preventDefault(); el.search.select(); return; }

  const selected = visible.find((p) => p.path === selectedPath);
  if (e.key === 'F2' && selected) { e.preventDefault(); editTitle(selected); return; }

  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
    // 검색칸에서 좌우 화살표는 글자 이동으로 남겨 둔다
    if (e.target === el.search && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
    if (e.target === el.sort) return;
    e.preventDefault();
    if (e.target.matches('button')) e.target.blur();
    moveSelection(e.key);
    return;
  }
  if (e.key === 'Enter' && selected) {
    e.preventDefault();
    // Ctrl+Enter 는 켜져 있어도 하나 더 실행
    if (e.ctrlKey) launch(selected);
    else openProject(selected);
  }
});

async function initialize() {
  document.body.inert = true;
  try {
    const info = await window.api.setupInfo().catch(() => null);
    if (info?.needed) {
      document.body.inert = false;
      openSetup(info);
      return;
    }
    await refresh();
    if (!info) el.status.textContent = t('처음 준비 정보를 불러오지 못했습니다.');
  } finally {
    document.body.inert = false;
  }
}
initialize();

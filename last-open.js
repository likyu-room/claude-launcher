// "마지막에 켜 둔 것" 을 계산한다. (파일·화면과 무관한 순수 계산 — 확인: node last-open.test.js)
//
// 상태: { keys: 지금 켜진 세션들, seen: { [프로젝트 경로]: 마지막으로 켜져 있던 시각 }, prev: 직전에 켜 두었던 경로들 }
// 켜져 있던 세션이 모두 사라진 뒤(재부팅·전부 끄기) 새 세션이 나타나면, 그때까지의 seen 을 prev 로 넘긴다.
const path = require('path');

// 창을 하나씩 닫고 PC 를 꺼도 한 묶음으로 기억하도록, 마지막 창이 꺼지기 전 이 시간 안에 닫힌 것까지 포함한다
const CLOSE_WINDOW_MS = 30 * 60 * 1000;

const EMPTY = { keys: [], seen: {}, prev: [] };

function recentlyOpen(seen) {
  const last = Math.max(0, ...Object.values(seen));
  return Object.keys(seen).filter((p) => last - seen[p] <= CLOSE_WINDOW_MS);
}

// 세션이 켜진 폴더(하위 폴더 포함) → 루트 바로 아래의 프로젝트 폴더
// projects: 그 폴더 자체가 프로젝트 하나인 것
function projectOf(cwd, roots, projects = []) {
  const base = cwd.toLowerCase();
  const single = projects.find((p) => base === p.toLowerCase() || base.startsWith(p.toLowerCase() + '\\'));
  if (single) return single;
  for (const root of roots) {
    const rel = path.win32.relative(root, cwd);
    if (!rel || rel.startsWith('..') || path.win32.isAbsolute(rel)) continue;
    return path.win32.join(root, rel.split('\\')[0]);
  }
  return null;
}

const keyOf = (s) => `${s.pid}:${s.startedAt}`;

// ponytail: 재부팅 뒤 하나만 켰다가 그것마저 끄면 그 하나가 '마지막' 이 된다 — 불편하면 직전 묶음을 여러 개 보관
function track(state, sessions, roots, now, projects = []) {
  const open = sessions
    .map((s) => ({ key: keyOf(s), dir: projectOf(s.cwd, roots, projects) }))
    .filter((s) => s.dir);
  if (!open.length) return state; // 다 꺼진 동안에는 마지막 기록을 그대로 둔다

  const continuing = open.some((s) => state.keys.includes(s.key));
  const before = recentlyOpen(state.seen);
  const seen = continuing ? { ...state.seen } : {};
  for (const s of open) seen[s.dir] = now;
  return {
    keys: open.map((s) => s.key).sort(),
    seen,
    prev: continuing || !before.length ? state.prev : before
  };
}

// track 을 부른 직후의 상태로, 다시 켤 후보를 돌려준다
function lastOpen(state, sessions) {
  const continuing = sessions.some((s) => state.keys.includes(keyOf(s)));
  return continuing ? state.prev : recentlyOpen(state.seen);
}

// 사이드바의 '자주 쓰는 프로젝트': 즐겨찾기한 것, 그다음 최근에 켠 것 5개. 켜져 있거나 없어진 폴더는 뺀다
function quickDirs(favorites, recents, openDirs, exists, recentMax = 5) {
  const used = new Set(openDirs.map((d) => d.toLowerCase()));
  const take = (dirs, max) => {
    const picked = [];
    for (const dir of [...dirs].sort((a, b) => (recents[b] || 0) - (recents[a] || 0))) {
      if (picked.length >= max) break;
      if (used.has(dir.toLowerCase()) || !exists(dir)) continue;
      used.add(dir.toLowerCase());
      picked.push(dir);
    }
    return picked;
  };
  return [
    ...take(favorites, Infinity).map((dir) => ({ dir, favorite: true })),
    ...take(Object.keys(recents), recentMax).map((dir) => ({ dir, favorite: false }))
  ];
}

module.exports = { EMPTY, CLOSE_WINDOW_MS, track, lastOpen, projectOf, quickDirs };

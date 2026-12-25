// 윈도우 터미널 겉모습. 여기 함수들은 파일을 건드리지 않는다 — 읽고 쓰는 일은 main.js 가 한다
const PROFILE_GUID = '{7c1a4c1e-5d0b-4c52-9a57-c1a0de1a0c01}';
const THEME_NAME = 'Claude Launcher';
const DEFAULT_FONT = 'Sarasa Mono K';

// 그룹마다 색 번호를 하나씩 준다. 이미 받은 번호는 그대로 두고, 새 그룹은 비어 있는 가장 앞 번호를 받는다
function assignColors(groups, prev = {}) {
  const names = [...new Set(Object.values(groups))].filter(Boolean).sort((a, b) => a.localeCompare(b, 'ko'));
  const next = {};
  for (const n of names) if (Number.isInteger(prev[n])) next[n] = prev[n];
  for (const n of names) {
    if (n in next) continue;
    const used = new Set(Object.values(next));
    let i = 0;
    while (used.has(i)) i++;
    next[n] = i;
  }
  return next;
}

function tabColor(look, colorIndex) {
  return Number.isInteger(colorIndex) ? look.groupColors[colorIndex % look.groupColors.length] : look.noGroupColor;
}

// 그룹이 없는 프로젝트가 받을 색 번호. 그룹은 색을 앞에서부터 쓰므로 뒤에서부터, 그중 가장 덜 쓴 번호를 준다
// ponytail: 색은 8가지뿐이라 (8 - 그룹 수)개를 넘으면 같은 색이 다시 나온다
function pickSolo(prev, groupColors, size) {
  const taken = new Set(Object.values(groupColors).map((n) => n % size));
  let free = [...Array(size).keys()].reverse().filter((n) => !taken.has(n));
  if (!free.length) free = [...Array(size).keys()].reverse();
  const uses = (n) => Object.values(prev).filter((v) => v === n).length;
  return free.reduce((best, n) => (uses(n) < uses(best) ? n : best));
}

// 그룹 이름순, 그룹 없음은 맨 뒤 — 런처 화면의 묶음 순서와 같다
function byGroup(paths, groups) {
  return [...paths].sort((a, b) => {
    const ga = groups[a] || '', gb = groups[b] || '';
    if (ga === gb) return 0;
    if (!ga || !gb) return ga ? -1 : 1;
    return ga.localeCompare(gb, 'ko');
  });
}

const clamp = (v, min, max, fallback) => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);
const upsert = (list, key, item) => [...(Array.isArray(list) ? list : []).filter((x) => x[key] !== item[key]), item];

// 터미널 설정(객체)에 런처 전용 모양을 더한 새 객체를 돌려준다. 사용자의 다른 프로필은 그대로 둔다.
// look 이 없으면 창 전체에 걸었던 것(탭 줄 색, 탭 너비)만 되돌린다
function applyLook(wt, look, custom, { imagePath, iconPath, before = {} }) {
  const out = { ...wt };
  if (!look) {
    if (out.theme === THEME_NAME) {
      for (const key of ['theme', 'tabWidthMode']) { // 꾸미기 전 값으로 되돌린다
        if (before[key] === undefined || before[key] === THEME_NAME) delete out[key];
        else out[key] = before[key];
      }
    }
    return out;
  }
  const opacity = clamp(custom.opacity, 30, 100, look.opacity);
  const padding = Number.isFinite(custom.padding) ? String(clamp(custom.padding, 0, 80)) : look.padding;
  const profile = {
    guid: PROFILE_GUID,
    name: THEME_NAME,
    hidden: true,
    commandline: 'powershell.exe',
    colorScheme: look.scheme.name,
    font: {
      face: custom.font || DEFAULT_FONT,
      size: clamp(custom.fontSize, 8, 28, look.fontSize),
      weight: clamp(custom.weight, 100, 900, 400),
      cellHeight: look.cellHeight
    },
    padding,
    opacity,
    useAcrylic: opacity < 100,
    icon: iconPath
  };
  if (imagePath) {
    Object.assign(profile, {
      backgroundImage: imagePath,
      backgroundImageOpacity: look.imageOpacity,
      backgroundImageStretchMode: 'uniformToFill',
      backgroundImageAlignment: 'bottomRight'
    });
  }
  const profiles = Array.isArray(wt.profiles) ? { list: wt.profiles } : { ...wt.profiles };
  out.profiles = { ...profiles, list: upsert(profiles.list, 'guid', profile) };
  out.schemes = upsert(wt.schemes, 'name', look.scheme);
  out.themes = upsert(wt.themes, 'name', {
    name: THEME_NAME,
    tabRow: look.tabRow,
    window: { applicationTheme: 'dark' }
  });
  out.theme = THEME_NAME;
  out.tabWidthMode = 'titleLength';
  return out;
}

module.exports = { PROFILE_GUID, DEFAULT_FONT, assignColors, pickSolo, tabColor, byGroup, applyLook };

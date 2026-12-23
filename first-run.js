// 처음 켤 때 보여 줄 폴더를 고른다. (파일·화면과 무관한 계산 — 확인: node first-run.test.js)
const path = require('path').win32;

// 이 폴더들은 프로젝트를 모아 두는 곳이 아니다. 바로 아래의 프로젝트는 하나씩 따로 보여 준다
const isCommon = (dir, home) => {
  const d = dir.toLowerCase(), h = home.toLowerCase();
  return path.parse(dir).root.toLowerCase() === d || d === h ||
    ['desktop', 'documents', 'downloads', 'onedrive', 'onedrive\\desktop', 'onedrive\\documents', 'onedrive\\바탕 화면', 'onedrive\\문서']
      .some((name) => d === path.join(h, name));
};
const isSystem = (dir) => /\\(appdata|windows|program files( \(x86\))?|programdata|node_modules|\.[^\\]+)(\\|$)/i.test(dir);

// known: 클로드 코드를 켠 적이 있는 폴더들 → [{ path, kind: 'folder' | 'project', count }] 많이 쓴 순
function suggestFolders(known, home, exists, max = 8) {
  const found = new Map();
  for (const raw of known) {
    const dir = path.normalize(raw).replace(/(.)\\$/, (m, c) => (c === ':' ? m : c));
    if (!path.isAbsolute(dir) || isSystem(dir) || isCommon(dir, home) || !exists(dir)) continue;
    const parent = path.dirname(dir);
    const single = isCommon(parent, home);
    const key = (single ? dir : parent).toLowerCase();
    const item = found.get(key) || { path: single ? dir : parent, kind: single ? 'project' : 'folder', dirs: new Set() };
    if (!single) item.kind = 'folder'; // 그 안에서도 켰다면 모아 두는 폴더다
    item.dirs.add(dir.toLowerCase());
    found.set(key, item);
  }
  const inside = (a, b) => a !== b && a.path.toLowerCase().startsWith(b.path.toLowerCase() + '\\');
  const items = [...found.values()];
  return items.filter((a) => !items.some((b) => inside(a, b)))
    .map(({ path: p, kind, dirs }) => ({ path: p, kind, count: dirs.size }))
    .sort((a, b) => b.count - a.count || a.path.localeCompare(b.path))
    .slice(0, max);
}

// 직접 고른 폴더가 프로젝트 하나인지, 여러 개를 모아 둔 곳인지 짐작한다. 화면에서 바꿀 수 있다
const MARKS = ['.git', 'CLAUDE.md', '.claude', 'package.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod', 'pom.xml', 'build.gradle'];
const folderKind = (dir, exists) => (MARKS.some((m) => exists(path.join(dir, m))) ? 'project' : 'folder');

module.exports = { suggestFolders, folderKind };

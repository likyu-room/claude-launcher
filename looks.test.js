// node looks.test.js
const assert = require('assert');
const { PROFILE_GUID, assignColors, pickSolo, tabColor, byGroup, applyLook } = require('./looks');

// 새 그룹이 생겨도 기존 색은 그대로, 이름을 바꾸면 비는 번호를 물려받는다
const c = assignColors({ a: '회사', b: '취미' });
assert.deepStrictEqual(c, { 취미: 0, 회사: 1 });
assert.deepStrictEqual(assignColors({ a: '회사', b: '취미', d: '가족' }, c), { 취미: 0, 회사: 1, 가족: 2 });
assert.deepStrictEqual(assignColors({ a: '일', b: '취미' }, c), { 취미: 0, 일: 1 });

const look = { groupColors: ['#1', '#2'], noGroupColor: '#0', scheme: { name: 'S' }, tabRow: {}, padding: '1', opacity: 90, fontSize: 12, cellHeight: '1.2', imageOpacity: 0.3 };
assert.strictEqual(tabColor(look, 3), '#2');
assert.strictEqual(tabColor(look, undefined), '#0');
assert.deepStrictEqual(byGroup(['x', 'a', 'b', 'c'], { a: '회사', b: '취미', c: '회사' }), ['b', 'a', 'c', 'x']);

// 그룹 없는 프로젝트: 그룹 색을 피해 서로 다른 색을 받고, 다 쓰면 다시 돌려 쓴다
const solo = {};
for (const p of 'abcdef') solo[p] = pickSolo(solo, { x: 0, y: 1, z: 2 }, 8);
assert.deepStrictEqual(Object.values(solo), [7, 6, 5, 4, 3, 7]);
assert.strictEqual(pickSolo({}, { x: 0, y: 1 }, 2), 1);

// 사용자의 프로필은 남고, 두 번 적용해도 늘어나지 않는다
const wt = { defaultProfile: '{u}', profiles: { defaults: {}, list: [{ guid: '{u}' }] }, schemes: [], themes: [] };
const once = applyLook(wt, look, { opacity: 5 }, { imagePath: 'p.png' });
const twice = applyLook(once, look, {}, {});
assert.strictEqual(once.profiles.list.length, 2);
assert.strictEqual(once.profiles.list[1].opacity, 30);
assert.strictEqual(twice.profiles.list.length, 2);
assert.strictEqual(twice.profiles.list[1].guid, PROFILE_GUID);
assert.ok(!('backgroundImage' in twice.profiles.list[1]));
assert.strictEqual(twice.defaultProfile, '{u}');
assert.strictEqual(wt.profiles.list.length, 1);
const off = applyLook(twice, null, {}, {});
assert.ok(!('theme' in off) && !('tabWidthMode' in off));
const fontOf = (custom) => applyLook({}, look, custom, {}).profiles.list[0].font;
assert.deepEqual([fontOf({}).weight, fontOf({ weight: 700 }).weight, fontOf({}).face], [400, 700, 'Sarasa Mono K']);
// 꾸미기를 끄면 꾸미기 전의 테마와 탭 너비로 돌아간다
{
  const LOOK = require('./looks/themes.json')[0];
  const before = { theme: 'old', tabWidthMode: 'equal', profiles: { list: [] } };
  const on = applyLook(before, LOOK, {}, { imagePath: '', iconPath: '' });
  const off = applyLook(on, null, {}, { before });
  assert.strictEqual(off.theme, 'old');
  assert.strictEqual(off.tabWidthMode, 'equal');
  assert.ok(!('theme' in applyLook(on, null, {}, {})));
}
console.log('looks: 통과');

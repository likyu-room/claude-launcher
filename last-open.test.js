const assert = require('assert');
const { EMPTY, track, lastOpen, projectOf } = require('./last-open');

const R = ['D:\\work'];
const MIN = 60 * 1000;
const s = (pid, name, startedAt = 1) => ({ pid, startedAt, cwd: `D:\\work\\${name}` });
const names = (list) => list.map((p) => p.split('\\').pop()).sort().join();

assert.strictEqual(projectOf('d:\\work\\a\\sub', R), 'D:\\work\\a');
assert.strictEqual(projectOf('D:\\work', R), null);
assert.strictEqual(projectOf('D:\\workshop\\a', R), null);
assert.strictEqual(projectOf('C:\\x', R), null);

// 셋을 켜 두고 재부팅 → 셋 다 후보
let st = track(EMPTY, [s(1, 'a'), s(2, 'b'), s(3, 'c')], R, 0);
st = track(st, [], R, MIN);
assert.strictEqual(names(lastOpen(st, [])), 'a,b,c');

// 재부팅 뒤 하나를 먼저 직접 켜도 나머지를 잊지 않는다
let live = [s(1, 'a', 99)]; // pid 가 우연히 같아도 시작 시각이 다르면 새 세션
st = track(st, live, R, 2 * MIN);
assert.strictEqual(names(lastOpen(st, live)), 'a,b,c');
live = [...live, s(12, 'b', 99)];
st = track(st, live, R, 3 * MIN);
assert.strictEqual(names(lastOpen(st, live)), 'a,b,c');

// 하나씩 닫고 끄면 모두 포함, 오래전에 닫은 것은 제외
st = track(EMPTY, [s(1, 'old'), s(2, 'b'), s(3, 'c')], R, 0);
st = track(st, [s(2, 'b'), s(3, 'c')], R, 60 * MIN);
st = track(st, [s(3, 'c')], R, 65 * MIN);
st = track(st, [], R, 66 * MIN);
assert.strictEqual(names(lastOpen(st, [])), 'b,c');

// 루트 밖에서 켠 세션만 있으면 기록을 건드리지 않는다
const out = [{ pid: 9, startedAt: 1, cwd: 'C:\\other' }];
assert.strictEqual(track(st, out, R, 70 * MIN), st);
assert.strictEqual(names(lastOpen(st, out)), 'b,c');

// 자주 쓰는 것: 별표 먼저, 최근 순, 켜진 것(대소문자 무시)과 없어진 폴더는 빼고 최근은 정한 수만
const { quickDirs } = require('./last-open');
const quick = quickDirs(['D:\\a', 'D:\\b', 'D:\\on'], { 'D:\\b': 9, 'D:\\c': 5, 'D:\\d': 7, 'D:\\e': 1, 'D:\\gone': 8 },
  ['d:\\ON'], (d) => d !== 'D:\\gone', 2);
assert.deepStrictEqual(quick.map((q) => q.dir.slice(3) + (q.favorite ? '*' : '')), ['b*', 'a*', 'd', 'c']);

console.log('last-open: 모두 통과');

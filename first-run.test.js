// node first-run.test.js
const assert = require('assert');
const { suggestFolders, folderKind } = require('./first-run');
const { projectOf } = require('./last-open');

const HOME = 'C:\\Users\\me';
const all = () => true;
const show = (list) => list.map((f) => `${f.kind}:${f.path}:${f.count}`);

// 모아 둔 폴더는 한 줄로, 대소문자·빗금이 달라도 하나로, 그 안쪽 폴더는 따로 보이지 않는다
assert.deepStrictEqual(show(suggestFolders(['D:/work/a', 'd:\\Work\\b', 'D:\\work\\b\\', 'D:\\work\\a\\sub'], HOME, all)), ['folder:D:\\work:2']);
// 내 폴더·바탕 화면·드라이브 바로 아래 것은 프로젝트 하나로 보인다. 내 폴더 자체와 시스템 폴더는 뺀다
assert.deepStrictEqual(show(suggestFolders([HOME, 'C:\\', HOME + '\\app', HOME + '\\Desktop\\blog', 'D:\\solo', 'C:\\Windows\\System32',
  HOME + '\\AppData\\Local\\x\\y', HOME + '\\.claude\\skills'], HOME, all)),
  ['project:C:\\Users\\me\\app:1', 'project:C:\\Users\\me\\Desktop\\blog:1', 'project:D:\\solo:1']);
// 없어진 폴더는 뺀다
assert.deepStrictEqual(suggestFolders(['D:\\gone\\a'], HOME, () => false), []);
assert.deepStrictEqual(suggestFolders([], HOME, all), []);
// 드라이브 아래 폴더 자체에서도, 그 안에서도 켰으면 모아 두는 폴더다
assert.deepStrictEqual(show(suggestFolders(['D:\\code', 'D:\\code\\a', 'D:\\code\\b'], HOME, all)), ['folder:D:\\code:3']);

assert.strictEqual(folderKind('D:\\x', (p) => p === 'D:\\x\\.git'), 'project');
assert.strictEqual(folderKind('D:\\x', () => false), 'folder');

// 프로젝트 하나로 넣은 폴더도 켜진 것으로 알아본다
assert.strictEqual(projectOf('C:\\Users\\me\\app\\src', [], ['C:\\Users\\me\\App']), 'C:\\Users\\me\\App');
assert.strictEqual(projectOf('C:\\Users\\me\\app2', [], ['C:\\Users\\me\\App']), null);
console.log('first-run: 통과');

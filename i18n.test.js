'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { LANGUAGES, t, setWords, resolveLanguage } = require('./i18n');
const dictionary = require('./locales/en.json');

const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
const check = (key, file) => assert.ok(Object.hasOwn(dictionary, key), file + ' 번역 누락: ' + key);

for (const file of ['main.js', ...fs.readdirSync(path.join(__dirname, 'renderer')).map(name => 'renderer/' + name)]) {
  const source = read(file);
  if (file.endsWith('.js')) {
    for (const [, , key] of source.matchAll(/\b(?:t|reportFatal)\(\s*(['"])(.*?)\1/g)) check(key, file);
    if (file === 'main.js') {
      const fonts = source.slice(source.indexOf('const PIXEL ='), source.indexOf('async function ensureFont'));
      for (const [, key] of fonts.matchAll(/'([^'\n]*[가-힣][^'\n]*)'/g)) check(key, file);
    }
  }
  if (file.endsWith('.html')) {
    const html = source.replace(/<!--[\s\S]*?-->/g, '');
    for (const [, attr, content] of html.matchAll(/(?:title|aria-label|placeholder)="([^"]+)"|>([^<>]+)</g)) {
      const key = (attr || content).trim().replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');
      if (/[가-힣]/.test(key)) check(key, file);
    }
  }
}
for (const theme of require('./looks/themes.json')) check(theme.name, 'looks/themes.json');

const slots = text => (text.match(/\{\w+\}/g) || []).sort();
for (const code of Object.keys(LANGUAGES).filter((c) => c !== 'ko')) {
  const words = require(`./locales/${code}.json`);
  assert.deepEqual(Object.keys(words).sort(), Object.keys(dictionary).sort(), code + ' 원문 목록이 다름');
  for (const [key, value] of Object.entries(words)) {
    assert.ok(value.trim(), code + ': ' + key);
    assert.deepEqual(slots(value), slots(key), code + ': ' + key);
    if (key !== '언어 (Language)' && key !== '한국어') assert.ok(!/[가-힣]/.test(value), code + ' 한국어가 남음: ' + value);
  }
}
for (const [choice, locale, expected] of [['system', 'ko-KR', 'ko'], ['system', 'fr', 'fr'], ['system', 'pt-PT', 'pt-BR'],
  ['system', 'zh-TW', 'zh-TW'], ['system', 'zh-Hant-HK', 'zh-TW'], ['system', 'zh-CN', 'zh-CN'], ['system', 'it', 'en'], ['ko', 'en-US', 'ko'], ['en', 'ko', 'en']]) {
  assert.equal(resolveLanguage(choice, locale), expected);
}
assert.equal(t('켜기'), '켜기');
setWords(dictionary);
assert.equal(t('켜기'), 'Launch');
assert.equal(t('사전에 없는 {name}', { name: '$&' }), '사전에 없는 $&');
assert.equal(t('{name} 켜기', { name: '그룹 없음' }), 'Launch 그룹 없음');
console.log(`언어: 통과 (${Object.keys(LANGUAGES).length}개 언어, 글 ${Object.keys(dictionary).length}개)`);

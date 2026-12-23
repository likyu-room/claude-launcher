'use strict';

// 한국어 원문이 열쇠다. 다른 언어는 locales/<언어>.json 에 { 원문: 번역 } 으로 둔다
const LANGUAGES = {
  ko: '한국어', en: 'English', ja: '日本語', 'zh-CN': '简体中文', 'zh-TW': '繁體中文',
  es: 'Español', fr: 'Français', de: 'Deutsch', 'pt-BR': 'Português (Brasil)', ru: 'Русский'
};
const languages = ['system', ...Object.keys(LANGUAGES)];

function resolveLanguage(choice, locale) {
  if (Object.hasOwn(LANGUAGES, choice)) return choice;
  if (/^zh/i.test(locale)) return /hant|tw|hk|mo/i.test(locale) ? 'zh-TW' : 'zh-CN';
  const base = locale.slice(0, 2).toLowerCase();
  return Object.keys(LANGUAGES).find((code) => code.slice(0, 2) === base) || 'en';
}

let words = {}; // 지금 언어의 번역. 한국어면 비어 있어 원문이 그대로 나온다
function setWords(next) {
  words = next;
}

function t(text, params) {
  const value = Object.hasOwn(words, text) ? words[text] : text;
  if (!params) return value;
  return value.replace(/\{(\w+)\}/g, (match, key) => Object.hasOwn(params, key) ? params[key] : match);
}

// 처음 읽은 HTML에서만 원문을 기억한다. 이후에 붙는 프로젝트 이름과 경로는 건드리지 않는다.
function bindStaticText(root) {
  const updates = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const original = node.data;
    const key = original.trim();
    if (/[가-힣]/.test(key)) updates.push(() => { node.data = original.replace(key, () => t(key)); });
  }
  for (const node of root.querySelectorAll('[title], [aria-label], [placeholder]')) {
    for (const attr of ['title', 'aria-label', 'placeholder']) {
      const key = node.getAttribute(attr);
      if (key) updates.push(() => node.setAttribute(attr, t(key)));
    }
  }
  const translate = () => updates.forEach(update => update());
  translate();
  return translate;
}

if (typeof module !== 'undefined') {
  module.exports = { LANGUAGES, languages, resolveLanguage, setWords, t };
} else {
  setWords(window.api.language.words);
  for (const select of document.querySelectorAll('.language-picker select')) {
    select.append(...Object.entries(LANGUAGES).map(([code, name]) => Object.assign(new Option(name, code), { lang: code })));
  }
  const translatePage = bindStaticText(document);
  function applyLanguage({ language, resolved, words: next }) {
    setWords(next);
    document.documentElement.lang = resolved;
    for (const select of document.querySelectorAll('.language-picker select')) select.value = language;
  }
  applyLanguage(window.api.language);
  document.documentElement.removeAttribute('data-localizing');
  window.api.onLanguage(info => {
    applyLanguage(info);
    translatePage();
    document.dispatchEvent(new Event('languagechange'));
  });
}

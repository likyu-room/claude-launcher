const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const m = require('./models');

assert.equal(m.modelLabel('opus'), 'Opus 5.6');
assert.equal(m.modelLabel('claude-opus-5-5'), 'Opus 5.5');
assert.equal(m.modelLabel('claude-haiku-4-5-20251001'), 'Haiku 4.5');
assert.equal(m.modelLabel('claude-opus-5-6[1m]'), 'Opus 5.6');
assert.equal(m.modelLabel('my-model'), 'my-model');
assert.equal(m.modelLabel(''), '');

const line = (model, extra = {}) => JSON.stringify({ type: 'assistant', timestamp: '2026-12-25T00:00:00Z', message: { model }, ...extra });
const at = Date.parse('2026-12-25T00:00:00Z');
assert.deepEqual(m.lastAnswer(['{"잘린', line('a'), line('b', { isSidechain: true }), line('<synthetic>'), ''].join('\n')), { model: 'a', at });
assert.equal(m.lastAnswer(''), null);
const answer = { model: 'old', at: 10 };
assert.equal(m.sessionModel({ answer, startedAt: 5, command: 'claude --model new' }), 'old');
assert.equal(m.sessionModel({ answer, startedAt: 20, command: 'claude --model new' }), 'new');
assert.equal(m.sessionModel({ answer, startedAt: 20, command: 'claude --resume x' }), 'old');
assert.equal(m.sessionModel({ answer: null, startedAt: 20, command: 'claude', fallback: 'opus' }), 'opus');

assert.equal(m.withoutChoice('--model opus --verbose -c', { model: 'x' }), '--verbose -c');
assert.equal(m.withoutChoice('--model=opus -r abc --continue --verbose', { model: 'x', resume: 'y' }), '--verbose');
assert.equal(m.withoutChoice('--resume --verbose', { resume: 'y' }), '--verbose');

// 실제 PowerShell 로 돌려 본다: 처음 → 쪽지대로 모델 바꿔 다시 → 쪽지대로 끄기
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "launcher'tab-"));
const note = (text) => `[IO.File]::WriteAllText($launcherNext, '${text}')`;
const script = m.tabScript({ dir, first: `'처음'; ${note('{"model":"m1","id":"s1"}')}`,
  again: `function Again { "다시 $args"; ${note('{"off":true}')} }; Again` });
assert.ok(m.encode(script).startsWith(m.TAB_MARK));
const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const out = execFileSync(powershell, ['-NoProfile', '-NoExit', '-EncodedCommand', m.encode('[Console]::OutputEncoding=[Text.Encoding]::UTF8;function Clear-Host {}\n' + script)],
  { encoding: 'utf8', input: '', timeout: 30000 });
assert.match(out, /처음[\s\S]*다시 --model m1 --resume s1/);
assert.deepEqual(fs.readdirSync(dir), []);

// 명령 프롬프트: 끄기면 창이 닫히고(&& 뒤가 돎), 직접 끝냈으면 남는다
const cmd = (first) => execFileSync(path.join(process.env.SystemRoot, 'System32', 'cmd.exe'), ['/c', `${powershell} -NoProfile -EncodedCommand ${m.encode(m.tabScript({ dir, first, again: 'x' }) + 'exit 1')} && echo CLOSED || echo STAY`],
  { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
assert.equal(cmd(note('{"off":true}')), 'CLOSED');
assert.equal(cmd(''), 'STAY');
fs.rmdirSync(dir);
console.log('모델: 통과');

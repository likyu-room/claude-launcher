// 세션의 모델을 알아내고, 같은 탭에서 모델을 바꾸거나 끄는 데 쓰는 계산. 파일과 프로세스는 main.js 가 다룬다 (확인: node models.test.js)
// 새 모델이 나오면 이 목록만 고친다
const MODELS = [
  { id: 'claude-fable-5-2', label: 'Fable 5.2' },
  { id: 'claude-opus-5-6', label: 'Opus 5.6' },
  { id: 'claude-sonnet-5-6', label: 'Sonnet 5.6' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5' }
];

// 'opus' 같은 짧은 이름은 목록의 최신 모델로 본다
function fullModel(name) {
  const id = String(name || '').trim().replace(/\[1m\]$/i, '');
  return MODELS.find((m) => m.id.split('-')[1] === id.toLowerCase())?.id || id;
}

// 화면에 보일 이름. 목록에 없는 예전 모델도 사실대로 보인다
function modelLabel(name) {
  const id = fullModel(name);
  const [, family, major, minor] = id.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/) || [];
  return family ? `${family[0].toUpperCase()}${family.slice(1)} ${major}${minor ? '.' + minor : ''}` : id;
}

// 대화 기록 끝부분에서 마지막으로 답한 모델. 잘린 첫 줄과 하위 에이전트의 답은 건너뛴다
function lastAnswer(text) {
  for (const line of text.split('\n').reverse()) {
    if (!line.includes('"assistant"')) continue;
    try {
      const o = JSON.parse(line);
      const model = o.type === 'assistant' && !o.isSidechain && o.message?.model;
      if (model && model !== '<synthetic>') return { model, at: Date.parse(o.timestamp) || 0 };
    } catch { /* 잘린 줄 */ }
  }
  return null;
}

const modelArg = (command) => String(command || '').match(/\s--model[=\s]+["']?([^\s"']+)/)?.[1] || '';

// 켠 뒤에 답한 적이 있으면 그 모델, 없으면 켤 때 정한 모델, 이어 연 대화면 지난 모델, 그것도 없으면 기본값
function sessionModel({ answer, startedAt, command, fallback }) {
  if (answer && answer.at >= startedAt) return answer.model;
  return modelArg(command) || answer?.model || fallback || '';
}

// 모델이나 대화를 따로 정해 켤 때, 설정의 '켜기 옵션'에 적힌 같은 종류의 옵션을 뺀다
function withoutChoice(args, { model, resume }) {
  let out = ' ' + args;
  if (model) out = out.replace(/\s--model[=\s]+("[^"]*"|'[^']*'|\S+)/g, '');
  if (resume) out = out.replace(/\s(--continue|-c)(?=\s|$)/g, '').replace(/\s(--resume|-r|--session-id)(?:[=\s]+(?!-)\S+)?(?=\s|$)/g, '');
  return out.trim();
}

// 탭에서 돌 PowerShell 글. 클로드가 끝났을 때 런처가 남긴 쪽지(<셸 pid>.next)가 있으면 같은 탭에서 이어 열거나 탭을 닫는다.
// 쪽지가 없으면(사용자가 직접 끝냄) 예전처럼 셸이 남는다. 첫 줄은 이 탭이 런처가 연 것인지 알아보는 표시다
const HEAD = '$claudeLauncherTab = 1\n';
const quote = (text) => `'${String(text).replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;
function tabScript({ first, again, dir }) {
  return HEAD + `$launcherNext = Join-Path ${quote(dir)} "$PID.next"
if (Test-Path -LiteralPath $launcherNext) { [IO.File]::Delete($launcherNext) }
${first}
while (Test-Path -LiteralPath $launcherNext) {
  $launcherDo = [IO.File]::ReadAllText($launcherNext) | ConvertFrom-Json
  [IO.File]::Delete($launcherNext)
  if ($launcherDo.off) { [Environment]::Exit(0) }
  $e = [char]27; [Console]::Write("$e[?1000l$e[?1002l$e[?1003l$e[?1006l$e[?1004l$e[?2004l$e[?1049l$e[<u$e[0m$e[?25h"); Clear-Host
  $launcherArgs = @('--model', $launcherDo.model)
  if ($launcherDo.id) { $launcherArgs += '--resume', $launcherDo.id }
  ${again} @launcherArgs
}
`;
}
const encode = (script) => Buffer.from(script, 'utf16le').toString('base64');
// base64 는 3바이트씩 묶인다. 묶음이 딱 떨어지는 곳까지만 견준다
const TAB_MARK = encode(HEAD).slice(0, Math.floor(HEAD.length * 2 / 3) * 4);

module.exports = { MODELS, fullModel, modelLabel, lastAnswer, modelArg, sessionModel, withoutChoice, tabScript, encode, TAB_MARK };

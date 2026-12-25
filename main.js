const { app, nativeTheme, BrowserWindow, ipcMain, dialog, shell, screen, Tray, Menu } = require('electron');
const path = require('path');
const readline = require('readline');
const os = require('os');
const fs = require('fs');
const { spawn, execFile } = require('child_process');
const { EMPTY, track, lastOpen, projectOf, quickDirs } = require('./last-open');
const { suggestFolders, folderKind } = require('./first-run');
const { PROFILE_GUID, assignColors, pickSolo, tabColor, byGroup, applyLook, DEFAULT_FONT } = require('./looks');
const { MODELS, fullModel, modelLabel, lastAnswer, sessionModel, withoutChoice, tabScript, encode, TAB_MARK } = require('./models');

// 이름만 적으면 윈도우가 프로젝트 폴더에 든 같은 이름의 가짜 파일을 먼저 켤 수 있다. 윈도우 프로그램은 늘 전체 경로로 켠다
const SYSTEM32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const CMD = path.join(SYSTEM32, 'cmd.exe');
const POWERSHELL = path.join(SYSTEM32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// 포터블 exe 로 실행할 때는 설정을 exe 옆에 두어, 폴더째 옮겨도 설정이 따라오게 한다.
// (PORTABLE_EXECUTABLE_DIR 는 electron-builder 의 portable 타겟이 넣어 주는 환경 변수)
const DATA_DIR = () =>
  process.env.PORTABLE_EXECUTABLE_DIR
    ? path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'launcher-data')
    : app.getPath('userData');

const SETTINGS_FILE = () => path.join(DATA_DIR(), 'settings.json');

const { t, setWords, resolveLanguage, languages } = require('./i18n');
const THEMES = ['system', 'light', 'dark'];
const DEFAULT_SETTINGS = {
  theme: 'dark',
  language: 'system',
  roots: [],               // 이 안의 폴더들이 프로젝트
  projects: [],            // 그 자체가 프로젝트 하나인 폴더
  terminal: 'wt',          // 'wt' | 'powershell' | 'cmd'
  claudeArgs: '',
  favorites: [],
  recents: {},             // { [절대경로]: 마지막 실행 timestamp }
  groups: {},              // { [절대경로]: 그룹 이름 }
  soloColors: {},          // { [그룹 없는 프로젝트 경로(소문자)]: 색 번호 }
  groupColors: {},         // { [그룹 이름]: 색 번호 } — 색 자체는 고른 분위기(looks/themes.json)가 정한다
  // 터미널 모양. id: null = 첫 번째 분위기, '' = 꾸미지 않음. 나머지는 비워 두면 분위기의 기본값
  look: { id: null, font: '', weight: null, fontSize: null, padding: null, opacity: null, image: true, imageFile: '' },
  collapsed: [],           // 접어 둔 그룹 이름 ('' = 그룹 없음)
  titles: {},              // { [절대경로]: 표시 이름 } — 폴더 이름은 그대로 둔다
  compact: false,
  closeOnLaunch: false,
  batchResume: false,      // 여러 개 켜기에서 지난 대화를 이어서 켤지. 마지막 선택을 기억한다
  skipModelConfirm: false, // 모델을 바꿀 때 묻지 않기
  remoteOnLaunch: false,   // 프로젝트를 켤 때 원격도 같이 켤지. 여러 개 켜기 창에서는 그때만 바꿀 수 있다
  live: { open: false, width: 240, quickOpen: true, slim: false },  // 터미널이나 런처 옆에 붙는 세로 목록
  sort: 'recent'           // 'recent' | 'name' | 'modified'
};

// 프로젝트 목록에서 제외할 폴더 이름
const IGNORED = new Set(['node_modules', 'dist', 'build', 'out', '__pycache__', 'venv', '.venv']);

let settingsCache = null;

function loadSettings() {
  if (settingsCache) return settingsCache;
  try {
    const raw = fs.readFileSync(SETTINGS_FILE(), 'utf8');
    const saved = JSON.parse(raw);
    // 예전에는 여러 개 켜기 창의 선택(batchRemote)만 있었다. 그 값을 이어받는다
    settingsCache = { ...DEFAULT_SETTINGS, remoteOnLaunch: saved.batchRemote ?? false, ...saved };
  } catch {
    settingsCache = { ...DEFAULT_SETTINGS };
    if (fs.existsSync(SETTINGS_FILE())) { // 깨진 설정은 덮어쓰기 전에 따로 남기고, 처음 준비부터 다시 묻는다
      try { fs.copyFileSync(SETTINGS_FILE(), SETTINGS_FILE() + '.broken'); } catch { /* 읽을 수도 없는 파일 */ }
      settingsCache.setupDone = false;
    }
  }
  if (!languages.includes(settingsCache.language)) settingsCache.language = DEFAULT_SETTINGS.language;
  if (!THEMES.includes(settingsCache.theme)) settingsCache.theme = DEFAULT_SETTINGS.theme;
  return settingsCache;
}

function saveSettings(patch) {
  settingsCache = { ...loadSettings(), ...patch };
  try {
    fs.mkdirSync(path.dirname(SETTINGS_FILE()), { recursive: true });
    // 쓰다가 PC 가 꺼져도 깨지지 않게 임시 파일을 거쳐 바꾼다
    fs.writeFileSync(SETTINGS_FILE() + '.tmp', JSON.stringify(settingsCache, null, 2), 'utf8');
    fs.renameSync(SETTINGS_FILE() + '.tmp', SETTINGS_FILE());
  } catch (e) {
    console.error('설정 저장 실패:', e);
  }
  return settingsCache;
}

// ── 터미널 모양 ────────────────────────────
const LOOKS_DIR = path.join(__dirname, 'looks');
const LOOKS = JSON.parse(fs.readFileSync(path.join(LOOKS_DIR, 'themes.json'), 'utf8'));

function currentLook() {
  const { look } = loadSettings();
  return look.id === '' ? null : LOOKS.find((l) => l.id === look.id) || LOOKS[0];
}

function terminalSettingsFile() {
  const local = process.env.LOCALAPPDATA || '';
  return [
    path.join(local, 'Packages', 'Microsoft.WindowsTerminal_8wekyb3d8bbwe', 'LocalState', 'settings.json'),
    path.join(local, 'Microsoft', 'Windows Terminal', 'settings.json')
  ].find((f) => fs.existsSync(f));
}

// 터미널은 포터블 exe 안의 파일을 못 읽으므로 그림과 아이콘을 설정 폴더로 꺼내 둔다
function unpack(from) {
  const to = path.join(DATA_DIR(), 'looks', path.basename(from));
  const data = fs.readFileSync(from);
  if (!fs.existsSync(to) || !fs.readFileSync(to).equals(data)) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, data);
  }
  return to;
}

// 꾸미기 전의 터미널 설정. 꾸미기를 끌 때 테마와 탭 너비를 되돌리는 데 쓴다
function readBefore(file) {
  try {
    return JSON.parse(fs.readFileSync(path.join(path.dirname(file), 'settings.before-launcher.json'), 'utf8').replace(/^\uFEFF/, ''));
  } catch { return {}; }
}

let lookReady = false;   // 전용 프로필이 터미널 설정에 들어갔는지. 아니면 기본 모양으로 연다

// 고른 모양을 터미널 설정 파일에 넣는다. 터미널이 바뀐 파일을 스스로 다시 읽는다.
// 읽지 못한 파일(주석이 있거나 깨진 것)은 덮어쓰지 않는다. 실패하면 이유를 돌려준다
function syncLook() {
  lookReady = false;
  if (loadSettings().setupDone === false) return ''; // 꾸며도 되는지 아직 묻지 않았다
  if (loadSettings().terminal !== 'wt') return '';
  const file = terminalSettingsFile();
  // 꾸미지 않고, 전에 꾸민 흔적도 없으면 터미널 설정은 열어 보기만 하고 둔다
  if (!currentLook() && !(file && fs.existsSync(path.join(path.dirname(file), 'settings.before-launcher.json')))) return '';
  if (!file) return { type: 'missing' };
  try {
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    const wt = JSON.parse(raw);
    const { look: custom } = loadSettings();
    const look = currentLook();
    const own = custom.imageFile && fs.existsSync(custom.imageFile) ? custom.imageFile : '';
    const next = applyLook(wt, look, custom, look ? {
      imagePath: custom.image ? own || unpack(path.join(LOOKS_DIR, look.image)) : '',
      iconPath: unpack(path.join(__dirname, 'build', 'icon.ico'))
    } : { before: readBefore(file) });
    if (JSON.stringify(next) !== JSON.stringify(wt)) {
      const backup = path.join(path.dirname(file), 'settings.before-launcher.json');
      if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);
      fs.writeFileSync(file + '.launcher-tmp', JSON.stringify(next, null, 4), 'utf8');
      fs.renameSync(file + '.launcher-tmp', file);
    }
    lookReady = Boolean(look);
    return '';
  } catch (e) {
    console.error('터미널 모양 적용 실패:', e);
    return { type: 'apply', message: e.message };
  }
}

// .git/HEAD 를 직접 읽어 브랜치 이름을 얻는다 (git 실행 없이 빠르게)
function readGitBranch(dir) {
  try {
    const head = fs.readFileSync(path.join(dir, '.git', 'HEAD'), 'utf8').trim();
    if (head.startsWith('ref: refs/heads/')) return head.slice('ref: refs/heads/'.length);
    return head.slice(0, 7); // detached HEAD
  } catch {
    return null;
  }
}

function describeProject(dir, name) {
  const has = (f) => fs.existsSync(path.join(dir, f));
  const tags = [];
  if (has('.claude') || has('CLAUDE.md')) tags.push('claude');
  if (has('package.json')) tags.push('node');
  if (has('requirements.txt') || has('pyproject.toml')) tags.push('python');
  if (has('Cargo.toml')) tags.push('rust');
  if (has('go.mod')) tags.push('go');

  let mtime = 0;
  try {
    mtime = fs.statSync(dir).mtimeMs;
  } catch { /* 접근 불가 폴더는 0으로 둔다 */ }

  return {
    name,
    path: dir,
    branch: has('.git') ? readGitBranch(dir) : null,
    isGit: has('.git'),
    tags,
    mtime
  };
}

function listProjects() {
  const { roots, projects: singles } = loadSettings();
  const seen = new Set();
  const projects = [];

  for (const root of roots) {
    let entries;
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue; // 없어진 루트 폴더는 조용히 건너뛴다
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.') || IGNORED.has(entry.name)) continue;
      const full = path.join(root, entry.name);
      if (seen.has(full.toLowerCase())) continue;
      seen.add(full.toLowerCase());
      projects.push(describeProject(full, entry.name));
    }
  }
  for (const dir of singles) {
    if (seen.has(dir.toLowerCase()) || !isDirectory(dir)) continue;
    seen.add(dir.toLowerCase());
    projects.push(describeProject(dir, path.basename(dir)));
  }
  return projects;
}

// ── 처음 켤 때 ─────────────────────────────
// 설정 파일이 없으면 화면에서 폴더와 꾸미기를 먼저 묻는다. 그 뒤로는 저장된 설정대로만 움직인다
const inPath = (exe) => new Promise((resolve) => execFile(path.join(SYSTEM32, 'where.exe'), [exe], { windowsHide: true }, (err) => resolve(!err)));

async function setupInfo() {
  const needed = loadSettings().setupDone === false;
  if (!needed) return { needed };
  let known = [];
  try {
    known = Object.keys(JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8')).projects || {});
  } catch { /* 클로드 코드를 아직 안 써 본 사람 */ }
  const [hasClaude, hasTerminal] = await Promise.all([inPath('claude'), inPath('wt.exe')]);
  return { needed, hasClaude, hasTerminal, folders: suggestFolders(known, os.homedir(), isDirectory) };
}

function isDirectory(dir) {
  try { return fs.statSync(dir).isDirectory(); } catch { return false; }
}

async function finishSetup({ roots, projects, decorate }) {
  const clean = (list) => [...new Set((Array.isArray(list) ? list : []).filter((d) => typeof d === 'string' && path.isAbsolute(d) && isDirectory(d)))];
  const hasTerminal = await inPath('wt.exe');
  saveSettings({
    roots: clean(roots),
    projects: clean(projects),
    terminal: hasTerminal ? 'wt' : 'powershell',
    look: {
      ...DEFAULT_SETTINGS.look,
      id: decorate && hasTerminal ? null : '',
      // 기본 글꼴은 한글용이라 키릴 문자 등이 벌어진다. 한국어가 아니면 터미널에 원래 든 글꼴로 시작한다
      ...(resolveLanguage(loadSettings().language, app.getLocale()) === 'ko' ? {} : { font: 'Cascadia Mono' })
    },
    setupDone: true
  });
  await ensureFont();
  return { ...loadSettings(), lookError: syncLook() };
}

// Claude Code 는 실행 중인 세션마다 ~/.claude/sessions/<pid>.json 에 cwd 를 남긴다.
// PC 를 끄면 파일이 남고, 다시 켠 뒤 같은 pid 를 다른 프로그램이 쓸 수 있다.
// 그래서 pid 가 살아 있고 시작 시각(procStart)까지 같은 것만 센다.
async function runningSessions() {
  const dir = path.join(os.homedir(), '.claude', 'sessions');
  let files;
  try {
    files = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const f of files) {
    if (!/^\d+\.json$/.test(f)) continue;
    try {
      const s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (typeof s.cwd !== 'string' || !s.cwd || !Number.isInteger(s.pid) || !isAlive(s.pid)) continue;
      out.push({ pid: s.pid, cwd: s.cwd, status: s.status || null, kind: s.kind, startedAt: s.startedAt, procStart: s.procStart, sessionId: s.sessionId,
        name: s.nameSource === 'derived' ? '' : String(s.name || '') });
    } catch { /* 쓰는 중이거나 깨진 파일은 건너뛴다 */ }
  }
  await verifyStarts(out);
  for (const s of out) Object.assign(s, tabInfo.get(`${s.pid}:${s.procStart}`));
  return out.filter((s) => sameProcess.get(`${s.pid}:${s.procStart}`) !== false);
}

// { 'pid:procStart': 그 pid 가 정말 그 세션인가 } — 처음 보는 세션만 PowerShell 로 한 번 확인한다
const sameProcess = new Map();
// { 'pid:procStart': { shell: 런처가 연 탭이면 그 셸의 pid(아니면 0), command: 클로드를 켠 명령 } }
const tabInfo = new Map();

async function verifyStarts(sessions) {
  const unknown = sessions.filter((s) =>
    Number.isInteger(s.pid) && s.procStart && !sameProcess.has(`${s.pid}:${s.procStart}`));
  if (!unknown.length) return;
  const script = `foreach ($i in ${unknown.map((s) => s.pid).join(',')}) {` +
    ' $p = Get-Process -Id $i -ErrorAction SilentlyContinue;' +
    ' if ($p -and $p.StartTime) { "$i`:$($p.StartTime.ToFileTimeUtc())";' +
    ' $w = Get-CimInstance Win32_Process -Filter "ProcessId=$i"; $shell = Get-CimInstance Win32_Process -Filter "ProcessId=$($w.ParentProcessId)";' +
    ` $own = if ("$($shell.CommandLine)".Contains('${TAB_MARK}')) { $shell.ProcessId } else { 0 };` +
    ' "tab $i $own $([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$w.CommandLine)))" } }; "done"';
  const lines = await new Promise((resolve) => {
    execFile(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 15000 },
      (_err, stdout) => resolve(String(stdout || '').split(/\r?\n/)));
  });
  // 확인 자체가 실패했으면 예전처럼 살아 있는 것으로 본다
  const checked = lines.includes('done');
  for (const s of unknown) {
    const key = `${s.pid}:${s.procStart}`;
    sameProcess.set(key, !checked || lines.includes(key));
    const [, , shell, command] = (lines.find((l) => l.startsWith(`tab ${s.pid} `)) || '').split(' ');
    tabInfo.set(key, { shell: Number(shell) || 0, command: Buffer.from(command || '', 'base64').toString('utf8') });
  }
}

// 켜져 있는 프로젝트를 계속 기록해 두었다가, 재부팅·전부 끄기 뒤에 한 번에 다시 켤 수 있게 한다.
// 자주 쓰는 파일이라 settings.json 과 따로 두고, 쓰다가 PC 가 꺼져도 깨지지 않게 임시 파일을 거쳐 바꾼다.
const LAST_OPEN_FILE = () => path.join(DATA_DIR(), 'last-open.json');
const SAVE_EVERY_MS = 5 * 60 * 1000;
let openState = null;
let openSavedAt = 0;

async function trackOpen() {
  if (!openState) {
    try {
      openState = { ...EMPTY, ...JSON.parse(fs.readFileSync(LAST_OPEN_FILE(), 'utf8')) };
    } catch {
      openState = EMPTY;
    }
  }
  const sessions = (await runningSessions()).filter((s) => s.kind === 'interactive');
  const now = Date.now();
  const next = track(openState, sessions, loadSettings().roots, now, loadSettings().projects);
  const changed = next.keys.join() !== openState.keys.join();
  const stale = next !== openState && now - openSavedAt > SAVE_EVERY_MS;
  openState = next;
  if (changed || stale) {
    try {
      fs.mkdirSync(DATA_DIR(), { recursive: true });
      fs.writeFileSync(LAST_OPEN_FILE() + '.tmp', JSON.stringify(openState, null, 2), 'utf8');
      fs.renameSync(LAST_OPEN_FILE() + '.tmp', LAST_OPEN_FILE());
      openSavedAt = now;
    } catch (e) {
      console.error('마지막에 켜 둔 목록 저장 실패:', e);
    }
  }
  return lastOpen(openState, sessions);
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

// 세션 pid 의 콘솔 창을 찾아 앞으로 가져온다. Windows Terminal 이면 콘솔 창은 숨은
// 가짜 창이고, 그 창의 소유자(GA_ROOTOWNER)가 실제 터미널 창이다.
// WT 에는 pid→탭 API 가 없어서, 창을 올린 뒤 켤 때 붙여 둔 탭 이름으로 탭을 고른다.
// 탭 이름이 대화 제목으로 바뀌어 있을 수도 있다 ("✳ 대화 제목"). 그래서 대화 제목으로 먼저, 없으면 프로젝트 이름으로 찾는다
// ponytail: 이름으로만 찾는다 — 켠 뒤 런처에서 이름을 바꾸면 창까지만 올라온다. 이름이 같은 탭은 번갈아 고른다
// 누를 때마다 PowerShell 을 새로 켜면 0.5초쯤 걸린다. 하나를 켜 두고 한 줄(pid 탭이름 대화제목)에 결과 한 줄(0 = 성공)씩 주고받는다
const FOCUS_SCRIPT = `
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class W {
  [DllImport("kernel32.dll")] public static extern bool FreeConsole();
  [DllImport("kernel32.dll")] public static extern bool AttachConsole(uint p);
  [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
}
"@
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
function Focus-Tab([uint32]$id, $title, $name) {
[W]::FreeConsole() | Out-Null
if (-not [W]::AttachConsole($id)) { return 2 }
$h = [W]::GetConsoleWindow()
[W]::FreeConsole() | Out-Null
if ($h -eq [IntPtr]::Zero) { return 3 }
$root = [W]::GetAncestor($h, 3)
if ($root -eq [IntPtr]::Zero) { $root = $h }
if ([W]::IsIconic($root)) { [W]::ShowWindow($root, 9) | Out-Null }
# Alt 키를 한 번 눌렀다 떼면 백그라운드 프로세스도 창을 앞으로 올릴 수 있다 (포그라운드 잠금 해제)
[W]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
[W]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
$front = [W]::SetForegroundWindow($root)
try {
  $all = @([System.Windows.Automation.AutomationElement]::FromHandle($root).FindAll('Descendants', $cond))
  $found = @($all | Where-Object { $name -and ($_.Current.Name -replace '^[^\\p{L}\\p{N}]+ ', '') -eq $name })
  if (-not $found.Count) { $found = @($all | Where-Object { $_.Current.Name -eq $title }) }
  $tabs = @($found | ForEach-Object { $_.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern) })
  if ($tabs.Count) {
    $now = -1
    for ($i = 0; $i -lt $tabs.Count; $i++) { if ($tabs[$i].Current.IsSelected) { $now = $i } }
    $tabs[($now + 1) % $tabs.Count].Select() | Out-Null
  }
} catch { }
if ($front) { return 0 } else { return 4 }
}
function Read-Text($s) { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($s)) }
$in = [Console]::In; $out = [Console]::Out
while ($null -ne ($line = $in.ReadLine())) {
  $code = 5
  try { $a = $line.Split(' '); $code = Focus-Tab $a[0] (Read-Text $a[1]) (Read-Text $a[2]) } catch { }
  $out.WriteLine([string]$code); $out.Flush()
}
`;

let focusHelper = null;

function startFocusHelper() {
  const child = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand',
    Buffer.from(FOCUS_SCRIPT, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const helper = focusHelper = { child, waiting: [] };
  const end = () => {
    if (focusHelper === helper) focusHelper = null; // 다음에 누를 때 새로 켠다
    for (const done of helper.waiting.splice(0)) done(false);
  };
  child.on('error', end);
  child.on('exit', end);
  child.stdin.on('error', () => {});
  readline.createInterface({ input: child.stdout }).on('line', (line) => helper.waiting.shift()?.(line.trim() === '0'));
  return helper;
}

async function focusSession(pid, dirPath) {
  if (!Number.isInteger(pid) || !isAlive(pid)) return false;
  const name = (await runningSessions()).find((s) => s.pid === pid)?.name || '';
  const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');
  const helper = focusHelper || startFocusHelper();
  return new Promise((resolve) => {
    const timer = setTimeout(() => helper.child.kill(), 5000); // 멈췄으면 끄고 실패로 알린다
    helper.waiting.push((ok) => { clearTimeout(timer); resolve(ok); });
    helper.child.stdin.write(`${pid} ${b64(tabTitle(dirPath))} ${b64(name)}\n`);
  });
}

// VS Code 실행 파일. 없으면 null — 카드에서 버튼을 숨긴다
function findCode(env = process.env) {
  const fromPath = (env.PATH || env.Path || '').split(';').filter((dir) => dir && fs.existsSync(path.join(dir, 'code.cmd')))
    .map((dir) => path.join(dir, '..', 'Code.exe'));
  const usual = [env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'), env.ProgramFiles, env['ProgramFiles(x86)']]
    .filter(Boolean).map((dir) => path.join(dir, 'Microsoft VS Code', 'Code.exe'));
  return [...fromPath, ...usual].find((file) => fs.existsSync(file)) || null;
}

// 터미널에 쓸 수 있는 글꼴: 글자 폭이 모두 같은 것만. 폭이 제각각이면 줄이 어긋난다.
// 한글이 없는 중국어·일본어 글꼴은 뺀다. 한 번 읽으면 런처를 끌 때까지 그대로 쓴다
const FONT_SCRIPT = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName PresentationCore
$ko = [Windows.Markup.XmlLanguage]::GetLanguage('ko-kr'); $en = [Windows.Markup.XmlLanguage]::GetLanguage('en-us')
$fonts = foreach ($f in [Windows.Media.Fonts]::SystemFontFamilies) {
  try {
    $g = $null
    if (-not (New-Object Windows.Media.Typeface($f, 'Normal', 'Normal', 'Normal')).TryGetGlyphTypeface([ref]$g)) { continue }
    $map = $g.CharacterToGlyphMap
    $widths = foreach ($c in 105, 87, 65, 48, 46) { if ($map.ContainsKey($c)) { [math]::Round($g.AdvanceWidths[$map[$c]], 3) } else { -1 } }
    if ($widths -contains -1 -or @($widths | Select-Object -Unique).Count -ne 1) { continue }
    $hangul = $map.ContainsKey(0xAC00)
    if (-not $hangul -and ($map.ContainsKey(0x4E00) -or $map.ContainsKey(0x20000))) { continue }
    $face = $f.FamilyNames[$en]; if (-not $face) { $face = $f.Source }
    $label = $f.FamilyNames[$ko]; if (-not $label) { $label = $face }
    $weights = @($f.FamilyTypefaces | Where-Object { $_.Style -eq [Windows.FontStyles]::Normal -and -not (New-Object Windows.Media.Typeface($f, $_.Style, $_.Weight, $_.Stretch)).IsBoldSimulated } | ForEach-Object { $_.Weight.ToOpenTypeWeight() } | Sort-Object -Unique)
    @{ face = $face; label = $label; hangul = $hangul; weights = $weights }
  } catch { }
}
ConvertTo-Json @($fonts) -Compress -Depth 4
`;
// 폭만 같으면 되는 것이 아니다. 장식 글꼴, 점자, 도장 글꼴까지 딸려 와서 눈으로 보고 읽기 좋은 것만 적어 둔다.
// { [글꼴 이름]: [보이는 이름, 짧은 느낌, 소개] } — 설치된 것만 이 순서로 보인다
const PIXEL = ' 도트 글꼴이라 글자 크기에 따라 흐려질 수 있으니, 또렷한 크기를 찾아보세요.';
const FONTS = {
  'Sarasa Mono K': ['Sarasa Mono K', '깔끔한 고딕', '한글 간격이 촘촘하고 자연스럽습니다. 무엇을 고를지 모를 때 무난합니다.'],
  'NanumGothicCoding': ['나눔고딕코딩', '얇고 단정함', '획이 얇고 단정합니다. 예전 기본 글꼴입니다.'],
  'LXGW WenKai Mono KR': ['문해 (LXGW WenKai)', '붓글씨 느낌', '붓으로 쓴 듯 부드럽습니다. 긴 글을 편하게 읽고 싶을 때 좋습니다.'],
  'Jetendard': ['Jetendard', '요즘 앱 느낌', '프리텐다드 한글과 JetBrains Mono 영어를 합쳤습니다. 글자 사이가 넓은 편입니다.'],
  'Monoplex KR': ['Monoplex KR', '단정한 고딕', '한글과 영어의 굵기가 고르고 차분합니다.'],
  'D2Coding': ['D2Coding', '또렷한 코딩용', '네이버가 만들었습니다. 작은 글씨도 또렷하고 1, l, I 처럼 헷갈리는 글자가 잘 구별됩니다.'],
  'GalmuriMono11': ['갈무리', '게임기 도트', '닌텐도 DS 글씨에서 따온 가벼운 도트입니다.', PIXEL],
  'NeoDunggeunmo Code': ['네오둥근모', '옛날 컴퓨터 도트', '옛 컴퓨터 화면의 둥근 도트입니다. 복고풍을 좋아하면 잘 맞습니다.', PIXEL],
  'Mulmaru Mono': ['물마루', '통통한 도트', '굵고 둥글어 귀엽습니다. 게임에 어울리게 만든 글꼴입니다.', PIXEL],
  'Cascadia Mono': ['Cascadia Mono', '윈도우 터미널 기본', '윈도우 터미널에 처음부터 들어 있는 영어 글꼴입니다.'],
  'Cascadia Code': ['Cascadia Code', '기호를 이어 그림', 'Cascadia Mono와 같은 모양이고, => 같은 기호를 하나로 이어 보여 줍니다.'],
  'Consolas': ['Consolas', '익숙한 영어', '윈도우에서 오래 쓰인 영어 글꼴입니다.'],
  'JetBrains Mono': ['JetBrains Mono', '키가 큰 영어', '소문자가 커서 작은 크기에서도 잘 읽힙니다.']
};
// 함께 넣어 주는 글꼴(모두 OFL, fonts/licenses). 설치되어 있지 않으면 고를 때 내 계정에만 설치한다
const BUNDLED = {
  'Sarasa Mono K': [['Sarasa Mono K', 'SarasaMonoK-Regular.ttf'], ['Sarasa Mono K Bold', 'SarasaMonoK-Bold.ttf']],
  'NanumGothicCoding': [['NanumGothicCoding', 'NanumGothicCoding-Regular.ttf'], ['NanumGothicCoding Bold', 'NanumGothicCoding-Bold.ttf']],
  'LXGW WenKai Mono KR': [['LXGW WenKai Mono KR Medium', 'LXGWWenKaiMonoKR-Medium.ttf']],
  'D2Coding': [['D2Coding', 'D2Coding.ttf']],
  'GalmuriMono11': [['GalmuriMono11', 'GalmuriMono11.ttf']],
  'NeoDunggeunmo Code': [['NeoDunggeunmo Code', 'neodgm_code.ttf']],
  'Mulmaru Mono': [['Mulmaru Mono', 'MulmaruMono.ttf']]
};

// 지금 고른 터미널 글꼴이 없으면 설치한다
async function ensureFont() {
  const { look, terminal } = loadSettings();
  const face = look.font || DEFAULT_FONT;
  if (look.id === '' || terminal !== 'wt' || !BUNDLED[face]) return;
  if ((await listFonts()).find((f) => f.face === face)?.installed) return;
  const dir = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Fonts');
  try {
    fs.mkdirSync(dir, { recursive: true });
    const items = BUNDLED[face].map(([name, file]) => {
      const to = path.join(dir, file);
      if (!fs.existsSync(to)) fs.writeFileSync(to, fs.readFileSync(path.join(__dirname, 'fonts', file)));
      return { name: `${name} (TrueType)`, file: to };
    });
    const script = `
$ErrorActionPreference = 'Stop'
Add-Type 'using System;using System.Runtime.InteropServices;public static class F{[DllImport("gdi32.dll",CharSet=CharSet.Unicode)]public static extern int AddFontResourceW(string f);[DllImport("user32.dll")]public static extern IntPtr SendMessageTimeoutW(IntPtr h,uint m,IntPtr w,IntPtr l,uint f,uint t,out IntPtr r);}'
$key = 'HKCU:\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts'
if (-not (Test-Path $key)) { New-Item $key -Force | Out-Null }
$items = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(JSON.stringify(items)).toString('base64')}')) | ConvertFrom-Json
foreach ($i in $items) { New-ItemProperty $key -Name $i.name -Value $i.file -PropertyType String -Force | Out-Null; [F]::AddFontResourceW($i.file) | Out-Null }
$r = [IntPtr]::Zero; [F]::SendMessageTimeoutW([IntPtr]0xffff, 0x1D, [IntPtr]::Zero, [IntPtr]::Zero, 2, 1000, [ref]$r) | Out-Null`;
    await new Promise((resolve, reject) => execFile(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, timeout: 20000 }, (err) => (err ? reject(err) : resolve())));
    fontList = null;
  } catch (e) {
    console.error('글꼴을 설치하지 못함:', e); // 터미널이 비슷한 글꼴로 대신 보여 준다
  }
}

let fontList = null;

function listFonts() {
  return fontList ||= new Promise((resolve) => {
    execFile(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(FONT_SCRIPT, 'utf16le').toString('base64')],
      { windowsHide: true, timeout: 20000, maxBuffer: 4 * 1024 * 1024 }, (_err, stdout) => {
        try {
          const found = new Map(JSON.parse(stdout).map((f) => [f.face, f]));
          resolve(Object.entries(FONTS).filter(([face]) => found.has(face) || BUNDLED[face])
            .map(([face, [label, feel, intro, pixel]]) => ({ face, label, feel, intro, pixel, installed: found.has(face),
              hangul: found.has(face) ? found.get(face).hangul : true,
              weights: found.has(face) ? [].concat(found.get(face).weights) : BUNDLED[face].length > 1 ? [400, 700] : [400], file: BUNDLED[face]?.[0][1] })));
        } catch {
          fontList = null; // 다음에 설정을 열 때 다시 읽는다
          resolve([]);
        }
      });
  });
}

// 원격 목록에 보일 이름. 세 가지 터미널의 따옴표·구분자(;) 규칙이 서로 달라서,
// 따옴표가 아예 필요 없도록 글자·숫자·_·- 만 남긴다. ("내 가계부" → "내-가계부")
function remoteName(title) {
  return title.replace(/[^\p{L}\p{N}_]+/gu, '-').replace(/^-+|-+$/g, '') || 'claude';
}

// Windows Terminal 탭에 붙일 이름. wt 는 따옴표 안의 ; 도 명령 구분자로 읽어서 뺀다
function tabTitle(dirPath) {
  const title = loadSettings().titles[dirPath] || path.basename(String(dirPath));
  return title.replace(/[;"\\\s]+/g, ' ').trim() || 'claude';
}

// 그룹이 있으면 그룹 색, 없으면 프로젝트마다 따로 받은 색
function colorOf(dirPath, group) {
  const look = currentLook() || LOOKS[0];
  const { groupColors, soloColors } = loadSettings();
  if (group) return tabColor(look, groupColors[group]);
  const key = dirPath.toLowerCase();
  let index = soloColors[key];
  if (!Number.isInteger(index)) {
    index = pickSolo(soloColors, groupColors, look.groupColors.length);
    saveSettings({ soloColors: { ...soloColors, [key]: index } });
  }
  return tabColor(look, index);
}

// 여러 개를 한꺼번에 띄우면 터미널 창끼리 엉킬 수 있어 조금씩 간격을 둔다
const LAUNCH_GAP_MS = 700;

// 화면에서 온 값이 정말 폴더인지 본다. 파일이면 열거나 켜지 않는다
const isProjectDir = (dir) => typeof dir === 'string' && path.isAbsolute(dir) && isDirectory(dir);

// wt 는 인자 안의 ; 도 명령 구분자로 읽는다
const wtArg = (text) => text.replace(/;/g, '\\;');

async function launchMany(dirPaths, remote, resume = false) {
  const open = resume ? await openIds() : [];
  // 같은 그룹의 탭이 나란히 붙도록 그룹 순서로 켠다
  for (const [i, dirPath] of byGroup(dirPaths.filter(isProjectDir), loadSettings().groups).entries()) {
    if (i) await new Promise((resolve) => setTimeout(resolve, LAUNCH_GAP_MS));
    launchProject(dirPath, remote, { resume: resume ? lastConversation(dirPath, open) : '' });
  }
}

// 선택한 폴더를 cwd 로 하는 터미널에서 claude 를 띄운다. Windows Terminal 이면 창 하나에 탭으로 모은다
function launchProject(dirPath, remote, { model = '', resume = '' } = {}) {
  const { terminal, claudeArgs, titles, groups } = loadSettings();
  const args = String(claudeArgs || '').replace(/[\r\n]+/g, ' ');
  const command = (choice) => {
    let cmd = `claude ${withoutChoice(args, choice)}`.trim();
    if (remote && !/--(remote-control|rc)(?=\s|$)/.test(cmd)) {
      cmd += ` --remote-control ${remoteName(titles[dirPath] || path.basename(dirPath))}`;
    }
    return cmd;
  };
  let first = command({ model, resume });
  if (model) first += ` --model ${model}`;
  if (resume) first += ` --resume ${resume}`;
  // 세 가지 터미널 모두 같은 PowerShell 글로 켜서, 켜 둔 채로 모델을 바꾸거나 탭까지 끌 수 있게 한다
  // 명령 프롬프트는 이 글이 0으로 끝나면(끄기) 창을 닫는다. 직접 끝냈을 때는 1을 돌려주어 창을 남긴다.
  // PowerShell 스크립트를 막아 둔 PC에서도 이 터미널로는 켜져야 하므로 그 창에서만 풀어 준다
  const script = encode(tabScript({ first, again: command({ model: true, resume: true }), dir: TABS_DIR() }) + (terminal === 'cmd' ? 'exit 1' : ''));

  let child;
  if (terminal === 'wt') {
    const color = colorOf(dirPath, groups[dirPath]);
    child = spawn('wt.exe', ['-w', 'claude-launcher', 'new-tab',
      ...(lookReady ? ['-p', PROFILE_GUID] : []), '--tabColor', color,
      '--title', tabTitle(dirPath), '--suppressApplicationTitle', // 없으면 탭이 전부 'Claude Code' 로 바뀐다
      '-d', wtArg(dirPath), POWERSHELL, '-NoExit', '-EncodedCommand', script], {
      detached: true,
      stdio: 'ignore'
    });
  } else if (terminal === 'cmd') {
    child = spawn(CMD, ['/c', 'start', '', CMD, '/k', `${POWERSHELL} -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${script} && exit`], {
      cwd: dirPath,
      env: { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' }, // cmd 가 프로젝트 폴더의 claude.bat 을 먼저 켜지 않게
      detached: true,
      stdio: 'ignore'
    });
  } else {
    child = spawn(CMD, ['/c', 'start', '', POWERSHELL, '-NoExit', '-EncodedCommand', script], {
      cwd: dirPath,
      detached: true,
      stdio: 'ignore'
    });
  }
  child.on('error', (e) => reportFatal('터미널을 열지 못했습니다', e));
  child.unref();

  const s = loadSettings();
  saveSettings({ recents: { ...s.recents, [dirPath]: Date.now() } });
}

// ── 켜진 세션의 모델 바꾸기와 끄기 ─────────────────────────
const TABS_DIR = () => path.join(DATA_DIR(), 'tabs');
const CLAUDE_DIR = path.join(os.homedir(), '.claude');
const TAIL_BYTES = 512 * 1024;
const answers = new Map(); // { [대화 기록 파일]: { stamp, answer } } — 바뀌지 않은 파일은 다시 읽지 않는다

const conversationDir = (cwd) => path.join(CLAUDE_DIR, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));

// 대화 기록에서 마지막으로 답한 모델. 답한 적이 없거나 파일이 없으면 null
function readAnswer(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const { size, mtimeMs } = fs.fstatSync(fd);
    const stamp = `${size}:${mtimeMs}`;
    const known = answers.get(file);
    if (known?.stamp === stamp) return known.answer;
    const data = Buffer.alloc(Math.min(size, TAIL_BYTES));
    fs.readSync(fd, data, 0, data.length, size - data.length);
    // 끝부분에 답이 없으면(긴 도구 결과) 전에 읽은 것을 그대로 쓴다
    const answer = lastAnswer(data.toString('utf8')) || known?.answer || null;
    answers.set(file, { stamp, answer });
    return answer;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

const SESSION_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const conversationFile = (s) => (SESSION_ID.test(s.sessionId) ? path.join(conversationDir(s.cwd), `${s.sessionId}.jsonl`) : '');

// 따로 정하지 않고 켤 때의 모델
function defaultModel(dir) {
  for (const file of [path.join(dir, '.claude', 'settings.local.json'), path.join(dir, '.claude', 'settings.json'), path.join(CLAUDE_DIR, 'settings.json')]) {
    try {
      const { model } = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (typeof model === 'string' && model) return model;
    } catch { /* 없는 파일 */ }
  }
  return '';
}

const modelOf = (s) => fullModel(sessionModel({ answer: readAnswer(conversationFile(s)), startedAt: s.startedAt, command: s.command, fallback: defaultModel(s.cwd) }));

// 이 폴더에서 마지막으로 나눈 대화. 답이 하나도 없는 대화는 이어 열 수 없고, 지금 켜져 있는 대화는 두 번 열면 엉키므로 건너뛴다
function lastConversation(dirPath, open = []) {
  const dir = conversationDir(dirPath);
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl') && SESSION_ID.test(f.slice(0, -6)) && !open.includes(f.slice(0, -6)))
      .map((f) => ({ id: f.slice(0, -6), file: path.join(dir, f), at: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.at - a.at).slice(0, 10).find((c) => readAnswer(c.file))?.id || '';
  } catch {
    return '';
  }
}

const isBusy = (s) => Boolean(s.status) && s.status !== 'idle';
const findSession = async (pid) => (await runningSessions()).find((s) => s.pid === pid && s.kind === 'interactive');
const notice = (text) => { if (liveWin && !liveWin.isDestroyed()) liveWin.webContents.send('live:notice', text); };

// 탭의 셸에 쪽지를 남기고 클로드만 끈다. 셸이 쪽지를 읽고 같은 탭에서 이어 열거나 탭을 닫는다
function endSession(s, next) {
  const file = path.join(TABS_DIR(), `${s.shell}.next`);
  try {
    fs.mkdirSync(TABS_DIR(), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next), 'utf8');
    process.kill(s.pid);
    return true;
  } catch (e) {
    console.error('세션을 끄지 못함:', e);
    fs.rmSync(file, { force: true });
    return false;
  }
}

const OLD_TAB = () => t("예전에 켠 탭이라 여기서 바꾸거나 끌 수 없습니다. 탭을 닫고 '지난 대화 이어서 켜기'로 한 번만 다시 켜 주세요");

async function switchModel(pid, model) {
  if (!MODELS.some((m) => m.id === model)) return;
  const check = async () => {
    const s = await findSession(pid);
    if (!s) return;
    if (!s.shell) return notice(OLD_TAB());
    if (isBusy(s)) return notice(t('작업이 끝난 뒤에 바꿀 수 있습니다'));
    return s;
  };
  let s = await check();
  if (!s || modelOf(s) === model) return;
  if (!loadSettings().skipModelConfirm) {
    const { response, checkboxChecked } = await dialog.showMessageBox(liveWin, {
      type: 'question', noLink: true, defaultId: 0, cancelId: 1, title: t('모델 바꾸기'),
      message: t('{name} 모델로 바꿀까요?', { name: modelLabel(model) }),
      detail: t('같은 탭에서 대화를 이어서 다시 엽니다. 입력창에 쓰다 만 글과 뒤에서 돌던 작업은 사라집니다.'),
      buttons: [t('바꾸기'), t('취소')], checkboxLabel: t('다시 묻지 않기')
    });
    if (response !== 0) return;
    if (checkboxChecked) saveSettings({ skipModelConfirm: true });
    s = await check(); // 묻는 동안 일을 시작했을 수 있다
    if (!s) return;
  }
  // 아직 나눈 말이 없으면 이어 열 대화도 없다
  const id = readAnswer(conversationFile(s)) ? s.sessionId : '';
  if (!endSession(s, { model, id })) notice(t('모델을 바꾸지 못했습니다'));
}

async function closeSession(pid) {
  let s = await findSession(pid);
  if (!s) return;
  if (!s.shell) return notice(OLD_TAB());
  if (isBusy(s)) {
    const { response } = await dialog.showMessageBox(liveWin, {
      type: 'warning', noLink: true, defaultId: 1, cancelId: 1, title: t('끄기'),
      message: t('아직 일하는 중입니다. 그래도 끌까요?'), detail: t('하던 일이 끊깁니다. 지금까지의 대화는 저장되어 있습니다.'),
      buttons: [t('끄기'), t('취소')]
    });
    if (response !== 0 || !(s = await findSession(pid))) return;
  }
  if (!endSession(s, { off: true })) notice(t('끄지 못했습니다'));
}

// 창이 좁아도 잘리지 않게 윈도우 메뉴를 쓴다
async function sessionMenu(pid, withClose) {
  const s = await findSession(pid);
  if (!s || !liveWin) return;
  const now = modelOf(s);
  const items = MODELS.map(({ id, label }) => ({ label, type: 'radio', checked: id === now, click: () => switchModel(pid, id) }));
  // 목록에 없는 예전 모델이면 맨 위에 지금 것을 보여 준다. 없으면 윈도우가 첫 줄을 고른 것처럼 그린다
  if (!MODELS.some((m) => m.id === now)) items.unshift({ label: modelLabel(now) || t('기본값'), type: 'radio', checked: true, enabled: false });
  if (withClose) items.push({ type: 'separator' }, { label: t('끄기'), click: () => closeSession(pid) });
  Menu.buildFromTemplate(items).popup({ window: liveWin });
}

const openIds = async () => (await runningSessions()).map((s) => s.sessionId);

async function launchMenu(dir, win, onStart) {
  if (!win || !isProjectDir(dir)) return;
  const resume = lastConversation(dir, await openIds());
  const start = (choice) => {
    launchProject(dir, loadSettings().remoteOnLaunch, choice);
    onStart();
  };
  Menu.buildFromTemplate([
    { label: t('지난 대화 이어서 켜기'), enabled: Boolean(resume), click: () => start({ resume }) },
    { type: 'separator' },
    { label: t('새 대화로 켜기'), enabled: false },
    ...MODELS.map(({ id, label }) => ({ label, click: () => start({ model: id }) }))
  ]).popup({ window: win });
}

async function quickMenu(dir) {
  await requireQuick(dir);
  await launchMenu(dir, liveWin, () => liveWin?.webContents.send('live:launching', dir));
}

// 목록에 보여 준 것만 켜거나 바꾼다
async function requireQuick(dir) {
  if (!(await liveItems()).quick.some((q) => q.dir === dir)) throw new Error(t('목록에 없는 프로젝트입니다.'));
}

// 창이 열리지 못한 채 앱이 조용히 종료되는 것을 막고, 원인을 눈에 보이게 남긴다
function reportFatal(where, err) {
  const detail = err && err.stack ? err.stack : err;
  const message = `${where}\n\n${detail}`;
  console.error(message);
  try {
    fs.mkdirSync(DATA_DIR(), { recursive: true });
    fs.appendFileSync(
      path.join(DATA_DIR(), 'launcher-error.log'),
      `[${new Date().toISOString()}] ${message}\n\n`,
      'utf8'
    );
  } catch { /* 로그조차 못 남기면 다이얼로그로만 알린다 */ }
  dialog.showErrorBox(t('런처 오류'), `${t(where)}\n\n${detail}`);
}

process.on('uncaughtException', (err) => reportFatal('예상하지 못한 오류가 났습니다', err));

// 트레이 아이콘. 완전히 끄는 것은 여기 '종료' 로만 한다
let tray = null;
let mainWin = null;
let liveWin = null;
let liveDock = null; // 목록 창을 따라다니게 하는 프로그램. { state: 마지막으로 알려 온 'left' | 'right' | 'over' | 'hide' | 'free' }
const LIVE_MIN_WIDTH = 180;
const SLIM_WIDTH = 52; // 얇게 접었을 때 너비
let quitting = false;
app.on('before-quit', () => { quitting = true; });

function createTray() {
  try {
    // app.getFileIcon(실행 파일)은 윈도우 기본 그림을 돌려줄 때가 있어 아이콘 파일을 바로 쓴다
    tray = new Tray(path.join(__dirname, 'build', 'icon.ico'));
  } catch (e) {
    console.error('트레이 아이콘을 만들지 못함 — X 를 누르면 예전처럼 꺼진다:', e);
    return;
  }
  updateTray();
  tray.on('click', showWindow);
}

function updateTray() {
  if (!tray) return;
  tray.setToolTip(t('클로드 런처'));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: t('열기'), click: showWindow },
    { label: t('사이드바'), click: () => setLive(!loadSettings().live.open) },
    { type: 'separator' },
    { label: t('종료'), click: () => app.quit() }
  ]));
}

function showWindow() {
  const win = mainWin;
  if (!win) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
}

// ── 사이드바 창 ─────────────────────────
// 터미널 탭이 많아지면 한 줄에서 밀려나 안 보인다. 켜진 것과 자주 쓰는 것을 세로로 보여 주는 좁은 창을 터미널이나 런처 옆에 붙인다
async function liveItems() {
  const { roots, projects, titles, groups, favorites, recents, live } = loadSettings();
  const own = (map, dir) => map[Object.keys(map).find((k) => k.toLowerCase() === dir.toLowerCase())];
  const describe = (dir) => {
    const group = own(groups, dir) || '';
    return { dir, title: own(titles, dir) || path.basename(dir), group, color: colorOf(dir, group) };
  };
  const rows = [];
  for (const s of await runningSessions()) {
    if (s.kind !== 'interactive') continue;
    const dir = projectOf(s.cwd, roots, projects) || s.cwd;
    rows.push({ ...describe(dir), pid: s.pid, name: s.name, status: s.status, model: modelLabel(modelOf(s)), managed: Boolean(s.shell) });
  }
  rows.sort((a, b) =>
    (!a.group - !b.group) || a.group.localeCompare(b.group, 'ko') || a.title.localeCompare(b.title, 'ko') || a.pid - b.pid);
  const quick = quickDirs(favorites, recents, rows.map((r) => r.dir), fs.existsSync)
    .map((q) => ({ ...describe(q.dir), favorite: q.favorite }));
  return { running: rows, quick, quickOpen: live.quickOpen !== false, slim: Boolean(live.slim) };
}

// 목록 창을 터미널 창이나 런처 창 옆에 붙여 둔다. 옮기기·크기·앞뒤 순서를 그 창에 맞추고, 숨기고 보이는 것은 런처에 알린다.
// 왼쪽에 자리가 없으면 오른쪽, 둘 다 없으면(최대화) 터미널은 안쪽 오른편에 겹치고 런처는 내용을 가리므로 숨긴다.
// 터미널이든 런처든 마지막에 쓴 창을 따라가고, 그 창이 없어지면 남은 창으로 간다. 목록 창이 없어지면 스스로 끝난다.
// 위치를 되풀이해 들여다보면 끌 때 뚝뚝 끊긴다. 창이 움직일 때마다 윈도우가 부르게 하고(SetWinEventHook), 타이머는 놓친 것만 바로잡는다
const DOCK_SCRIPT = `
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class D {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int l, t, r, b; }
  [StructLayout(LayoutKind.Sequential)] public struct M { public int size; public R mon, work; public uint flags; }
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref M i);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int t, uint f);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out R r, int n);
  const string WT = "CASCADIA_HOSTING_WINDOW_CLASS";
  static string state = "";
  static void Say(string s) { if (s != state) { state = s; Console.WriteLine(s); } }

  [StructLayout(LayoutKind.Sequential)] struct Msg { public IntPtr h; public uint m; public IntPtr w, l; public uint t; public int x, y; }
  delegate void Hook(IntPtr hook, uint ev, IntPtr h, int obj, int child, uint thread, uint time);
  [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint a, uint b, IntPtr mod, Hook f, uint pid, uint thread, uint flags);
  [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr k);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern int GetMessage(out Msg m, IntPtr h, uint a, uint b);
  [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref Msg m);
  [DllImport("user32.dll")] static extern UIntPtr SetTimer(IntPtr h, UIntPtr id, uint ms, IntPtr f);

  static IntPtr me, app, wt, moveHook; // wt = 지금 붙어 있는 창(터미널이나 런처)
  static bool wasRight;
  static uint wtPid;
  static int lastX, lastY, lastH;
  static readonly StringBuilder name = new StringBuilder(64);
  static readonly Hook onEvent = OnEvent; // 놓아 두면 메모리 정리 때 사라져서 붙잡아 둔다

  static void OnEvent(IntPtr hook, uint ev, IntPtr h, int obj, int child, uint thread, uint time) {
    if (ev == 0x800B && (h != wt || obj != 0)) return; // 붙어 있는 창 자체가 움직인 것만
    Tick(false);
  }

  static bool Usable(IntPtr h) { return IsWindow(h) && IsWindowVisible(h) && !IsIconic(h); }

  static R edge;

  static void Tick(bool check) {
    IntPtr fg = GetForegroundWindow();
    name.Length = 0;
    GetClassName(fg, name, 64);
    if (name.ToString() == WT || fg == app) wt = fg;
    if (!Usable(wt)) {
      IntPtr term = FindWindow(WT, null);
      wt = Usable(term) || !Usable(app) ? term : app;
    }
    if (wt == IntPtr.Zero) { Say("free"); return; }
    uint pid;
    GetWindowThreadProcessId(wt, out pid);
    if (pid != wtPid) {
      if (moveHook != IntPtr.Zero) UnhookWinEvent(moveHook);
      moveHook = SetWinEventHook(0x800B, 0x800B, IntPtr.Zero, onEvent, pid, 0, 0);
      wtPid = pid;
    }
    if (!IsWindowVisible(wt) || IsIconic(wt)) { Say("hide"); return; }
    R t, m;
    if (DwmGetWindowAttribute(wt, 9, out t, 16) != 0 || !GetWindowRect(me, out m)) return;
    M mi = new M(); mi.size = Marshal.SizeOf(typeof(M));
    GetMonitorInfo(MonitorFromWindow(wt, 2), ref mi);
    // 창에는 눈에 안 보이는 테두리가 있을 수 있다. 자리는 보이는 테두리로 계산하고, 옮길 때만 그만큼 더한다
    R o = m, v;
    if (IsWindowVisible(me) && DwmGetWindowAttribute(me, 9, out v, 16) == 0 && v.r > v.l) { m = v; edge = new R(); edge.l = m.l - o.l; edge.t = m.t - o.t; edge.r = o.r - m.r; edge.b = o.b - m.b; }
    else { m.l += edge.l; m.t += edge.t; m.r -= edge.r; m.b -= edge.b; }
    int w = m.r - m.l, x, y = t.t, h = t.b - t.t;
    bool over = false, left = t.l - w >= mi.work.l;
    if (w < 150 && wasRight && t.r + w <= mi.work.r) left = false; // 얇게 접으면 있던 쪽에 그대로 둔다
    wasRight = !left;
    if (left) x = t.l - w;
    else if (t.r + w <= mi.work.r) x = t.r;
    else if (wt == app) { Say("hide"); return; }
    else { over = true; x = t.r - w - 24; y += 56; h -= 80; }
    // 보낸 이동은 조금 뒤에 반영되므로 끄는 동안에는 마지막으로 보낸 자리와 견주고, 타이머 때만 실제 자리를 본다
    if (check) { lastX = m.l; lastY = m.t; lastH = m.b - m.t; }
    bool size = h != lastH, moved = size || x != lastX || y != lastY;
    // 옆에 있을 때는 터미널 바로 뒤, 겹칠 때는 터미널을 쓰는 동안만 앞에 둔다
    // 확인 창이 떠 있으면(그동안 사이드바는 눌리지 않는다) 순서를 그대로 둔다. 옮기면 확인 창까지 터미널 뒤로 끌려간다
    bool order = IsWindowEnabled(me) && (over ? fg == wt && GetWindow(wt, 3) != me : GetWindow(wt, 2) != me);
    if (moved || order) SetWindowPos(me, over ? IntPtr.Zero : wt, x - edge.l, y - edge.t, w + edge.l + edge.r, h + edge.t + edge.b, 0x4010u | (order ? 0u : 4u) | (size ? 0u : 1u));
    lastX = x; lastY = y; lastH = h;
    Say(over ? "over" : left ? "left" : "right");
  }

  public static void Run(long handle, long launcher) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    System.Diagnostics.Process.GetCurrentProcess().PriorityClass = System.Diagnostics.ProcessPriorityClass.AboveNormal;
    me = new IntPtr(handle);
    app = new IntPtr(launcher);
    SetWinEventHook(3, 3, IntPtr.Zero, onEvent, 0, 0, 0);       // 앞에 온 창이 바뀜
    SetWinEventHook(0x16, 0x17, IntPtr.Zero, onEvent, 0, 0, 0); // 내리기·올리기
    SetTimer(IntPtr.Zero, UIntPtr.Zero, 250, IntPtr.Zero);
    Tick(true);
    Msg msg;
    while (IsWindow(me) && GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {
      if (msg.m == 0x113) Tick(true); else DispatchMessage(ref msg);
    }
  }
}
"@
[D]::Run(__HWND__, __APP__)
`;

function dock(win) {
  const handle = (w) => (w && !w.isDestroyed() ? String(w.getNativeWindowHandle().readBigInt64LE()) : '0');
  const script = DOCK_SCRIPT.replace('__HWND__', handle(win)).replace('__APP__', handle(mainWin));
  const child = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const self = liveDock = { state: 'wait' };
  child.stdout.on('data', (data) => {
    if (win.isDestroyed()) return;
    self.state = String(data).trim().split(/\s+/).pop();
    if (self.state === 'free') { // 붙을 창이 없다. 화면 왼쪽 끝에 혼자 둔다
      const { x, y, height } = screen.getPrimaryDisplay().workArea;
      win.setBounds({ x, y, width: liveWidth(), height }); // 지금 너비를 되읽으면 배율 반올림으로 조금씩 늘어난다
    }
    updateLive();
  });
  child.on('error', () => { self.state = 'free'; updateLive(); });
  child.on('exit', () => { if (liveDock === self) liveDock = null; }); // 다음에 열 때 다시 켠다
  win.on('closed', () => child.kill());
}

// 창을 그리기 전에도 style.css의 --bg, --text-dim과 같은 색을 쓴다.
function windowColors() {
  return nativeTheme.shouldUseDarkColors
    ? { color: '#0f1115', symbolColor: '#abb4c7' }
    : { color: '#e8edf3', symbolColor: '#495569' };
}

function updateWindowColors() {
  const colors = windowColors();
  for (const win of [mainWin, liveWin]) {
    if (!win || win.isDestroyed()) continue;
    win.setBackgroundColor(colors.color);
    if (win === mainWin && process.platform === 'win32') win.setTitleBarOverlay({ ...colors, height: 44 });
  }
}

function liveWidth() {
  const { slim, width } = loadSettings().live;
  return slim ? SLIM_WIDTH : width || DEFAULT_SETTINGS.live.width;
}

// 붙어 있는 쪽 모서리는 그대로 두고 반대쪽만 줄이거나 늘린다
function setSlim(slim) {
  saveSettings({ live: { ...loadSettings().live, slim } });
  if (!liveWin) return;
  const old = liveWin.getBounds();
  const width = liveWidth();
  const keepRight = ['left', 'over'].includes(liveDock?.state);
  liveWin.setMinimumSize(slim ? SLIM_WIDTH : LIVE_MIN_WIDTH, 160);
  liveWin.setBounds({ ...old, width, x: keepRight ? old.x + old.width - width : old.x });
}

function updateLive() {
  if (!liveWin || liveWin.isDestroyed() || !liveDock) return;
  const show = loadSettings().live.open && !['wait', 'hide'].includes(liveDock.state);
  if (show && !liveWin.isVisible()) liveWin.showInactive();
  else if (!show && liveWin.isVisible()) liveWin.hide();
}

// 창과 따라다니는 프로그램을 새로 켜면 1초쯤 걸린다. 닫아도 숨기기만 해서 다음에 바로 나오게 한다
function setLive(open) {
  saveSettings({ live: { ...loadSettings().live, open } });
  if (!liveWin) createLive();
  else if (!liveDock) dock(liveWin);
  updateLive();
}

function createLive() {
  const area = screen.getPrimaryDisplay().workArea;
  const { slim } = loadSettings().live;
  const width = liveWidth();
  const win = liveWin = new BrowserWindow({
    width,
    height: 520,
    x: area.x + area.width - width - 16,
    y: area.y + 16,
    minWidth: slim ? SLIM_WIDTH : LIVE_MIN_WIDTH,
    minHeight: 160,
    title: t('사이드바'),
    icon: path.join(__dirname, 'build', 'icon.ico'),
    backgroundColor: windowColors().color,
    show: false,
    frame: false,
    skipTaskbar: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  const save = (patch) => saveSettings({ live: { ...loadSettings().live, ...patch } });
  win.once('ready-to-show', () => dock(win));
  win.on('will-resize', (e) => { if (loadSettings().live.slim) e.preventDefault(); }); // 접은 너비는 정해져 있다
  win.on('resized', () => { if (!loadSettings().live.slim) save({ width: win.getBounds().width }); });
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    setLive(false);
  });
  win.on('session-end', () => { quitting = true; });
  win.on('closed', () => { liveWin = null; });
  win.loadFile(path.join(__dirname, 'renderer', 'live.html')).catch((err) => console.error('사이드바를 열지 못함:', err));
}

function createWindow() {
  const win = mainWin = new BrowserWindow({
    width: 1080,
    height: 720,
    minWidth: 720,
    minHeight: 480,
    backgroundColor: windowColors().color,
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...windowColors(), height: 44 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  // ready-to-show 가 오지 않아도 창이 영영 숨어 있지 않도록 폴백을 둔다
  const showTimer = setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible()) win.show();
  }, 3000);

  win.once('ready-to-show', () => {
    clearTimeout(showTimer);
    win.show();
  });

  // X 를 눌러도 끄지 않고 숨긴다 — 런처가 꺼져 있으면 켜 둔 프로젝트를 기록할 수 없다
  win.on('close', (e) => {
    if (quitting || !tray) return;
    e.preventDefault();
    win.hide();
  });
  win.on('session-end', () => { quitting = true; }); // PC 끄기를 막지 않는다

  // 트레이 아이콘이 없어 정말 닫힌 경우, 목록 창만 남아 앱이 꺼지지 않는 일을 막는다
  win.on('closed', () => {
    mainWin = null;
    quitting = true;
    liveWin?.close();
  });

  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    clearTimeout(showTimer);
    reportFatal('화면을 불러오지 못했습니다', `${desc} (${code})\n${url}`);
  });

  win.webContents.on('render-process-gone', (_e, details) => {
    reportFatal('화면이 갑자기 꺼졌습니다', `reason=${details.reason} exitCode=${details.exitCode}`);
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html')).catch((err) => {
    clearTimeout(showTimer);
    reportFatal('화면 파일을 불러오지 못했습니다', err);
  });

  return win;
}

// 이미 실행 중이면 새 인스턴스를 띄우지 않고 기존 창을 앞으로 가져온다
// (중복 실행이 쌓이면 캐시 충돌로 창이 뜨지 않는 인스턴스가 생긴다)
// ── 업데이트 ────────────────────────────────
// 설치한 런처만 깃허브 릴리스에서 새 버전을 찾아 미리 받아 둔다. 적용은 사용자가 누르거나 런처를 종료할 때 한다
let updater = null;
// 정보 칸에서 여는 주소. 화면은 이름만 보내고 주소는 여기 적힌 것만 연다. 후원 주소가 비어 있으면 단추를 숨긴다
const REPO = 'https://github.com/likyu-room/claude-launcher';
const LINKS = {
  star: REPO,
  releases: `${REPO}/releases`,
  issues: `${REPO}/issues`,
  license: `${REPO}/blob/main/LICENSE`,
  sponsor: ''
};

let updateVersion = '';
let applying = false;

// off: 설치본이 아님, latest: 최신, downloading: 받는 중, ready: 적용할 수 있음, error: 확인하지 못함
async function checkUpdate() {
  if (!updater) return { state: 'off' };
  if (updateVersion) return { state: 'ready', version: updateVersion };
  try {
    const found = await updater.checkForUpdates();
    if (updateVersion) return { state: 'ready', version: updateVersion };
    return found?.isUpdateAvailable ? { state: 'downloading', version: found.updateInfo.version } : { state: 'latest' };
  } catch {
    return { state: 'error' };
  }
}

function startUpdates() {
  if (!app.isPackaged || process.env.PORTABLE_EXECUTABLE_DIR) return;
  updater = require('electron-updater').autoUpdater;
  updater.on('error', (e) => {
    console.error('업데이트 실패:', e.message); // 인터넷이 없어도 런처는 그대로 쓴다
    if (!applying) return;
    applying = false;
    updateVersion = ''; // 받아 둔 파일을 못 쓰면 단추를 거두고 다음 확인 때 다시 받는다
    mainWin?.webContents.send('update:ready', '');
  });
  updater.on('update-downloaded', ({ version }) => {
    updateVersion = version;
    mainWin?.webContents.send('update:ready', version);
  });
  const check = () => updater.checkForUpdates().catch(() => {});
  check();
  setInterval(check, 60 * 60 * 1000);
}

// 런처 화면은 자기 파일만 보여 준다. 끌어다 놓은 파일이나 링크로 다른 화면이 열리면 런처 기능을 쓸 수 있게 되므로 막는다
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-navigate', (e) => e.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);

  app.whenReady().then(async () => {
    const locale = app.getLocale();
    const languageInfo = () => {
      const { language } = loadSettings();
      const resolved = resolveLanguage(language, locale);
      // 번역이 빠진 글은 영어로 보인다
      const words = resolved === 'ko' ? {} : { ...require('./locales/en.json'), ...require(`./locales/${resolved}.json`) };
      return { language, resolved, words };
    };
    setWords(languageInfo().words);
    ipcMain.on('language:get', (event) => { event.returnValue = languageInfo(); });
    nativeTheme.themeSource = loadSettings().theme;
    nativeTheme.on('updated', updateWindowColors);
    if (!fs.existsSync(SETTINGS_FILE())) saveSettings({ setupDone: false });
    saveSettings({ groupColors: assignColors(loadSettings().groups, loadSettings().groupColors) });
    syncLook();

    ipcMain.handle('settings:get', () => loadSettings());
    ipcMain.handle('setup:info', () => setupInfo());
    ipcMain.handle('setup:finish', (_e, choice) => finishSetup(choice || {}));
    ipcMain.handle('folder:kind', (_e, dir) => folderKind(String(dir), fs.existsSync));
    ipcMain.handle('settings:set', async (_e, input) => {
      const patch = Object.fromEntries(Object.entries(input || {}).filter(([key]) => Object.hasOwn(DEFAULT_SETTINGS, key)));
      if (Object.hasOwn(patch, 'language') && !languages.includes(patch.language)) {
        throw new Error(t('지원하지 않는 언어입니다.'));
      }
      if (Object.hasOwn(patch, 'theme')) {
        if (!THEMES.includes(patch.theme)) throw new Error(t('지원하지 않는 런처 테마입니다.'));
        nativeTheme.themeSource = patch.theme;
      }
      if (patch.groups) patch.groupColors = assignColors(patch.groups, loadSettings().groupColors);
      const saved = saveSettings(patch);
      if (patch.language) {
        const info = languageInfo();
        setWords(info.words);
        updateTray();
        for (const win of [mainWin, liveWin]) {
          if (win && !win.isDestroyed()) win.webContents.send('language:changed', info);
        }
      }
      if (patch.look) await ensureFont();
      return patch.look || patch.terminal ? { ...saved, lookError: syncLook() } : saved;
    });
    ipcMain.handle('looks:list', () => LOOKS);
    ipcMain.handle('fonts:list', () => listFonts());
    ipcMain.handle('projects:list', () => listProjects());
    ipcMain.handle('sessions:running', () => runningSessions());
    ipcMain.handle('session:focus', (_e, pid, dirPath) => focusSession(pid, dirPath));

    ipcMain.handle('live:items', () => liveItems());
    ipcMain.handle('live:toggle', () => setLive(!loadSettings().live.open));
    ipcMain.handle('live:quickOpen', (_e, open) => {
      saveSettings({ live: { ...loadSettings().live, quickOpen: Boolean(open) } });
    });
    ipcMain.handle('live:sessionMenu', (_e, pid, withClose) => sessionMenu(pid, Boolean(withClose)));
    ipcMain.handle('live:quickMenu', (_e, dirPath) => quickMenu(dirPath));
    ipcMain.handle('live:close', (_e, pid) => closeSession(pid));
    ipcMain.handle('live:slim', (_e, slim) => setSlim(Boolean(slim)));
    ipcMain.handle('live:launch', async (_e, dirPath) => {
      await requireQuick(dirPath);
      await launchMany([dirPath], loadSettings().remoteOnLaunch);
      return true;
    });
    ipcMain.handle('live:favorite', async (_e, dirPath, on) => {
      await requireQuick(dirPath);
      const others = loadSettings().favorites.filter((f) => f.toLowerCase() !== dirPath.toLowerCase());
      const { favorites } = saveSettings({ favorites: on ? [...others, dirPath] : others });
      mainWin?.webContents.send('favorites:changed', favorites); // 런처 창이 옛 별표로 덮어쓰지 않게 알린다
    });
    ipcMain.handle('update:version', () => updateVersion);
    ipcMain.handle('update:check', checkUpdate);
    ipcMain.handle('app:about', () => ({ version: app.getVersion(), links: Object.keys(LINKS).filter((name) => LINKS[name]) }));
    ipcMain.handle('link:open', (_e, name) => {
      if (Object.hasOwn(LINKS, name) && LINKS[name]) return shell.openExternal(LINKS[name]);
    });
    ipcMain.handle('update:apply', () => {
      if (!updateVersion) return;
      applying = true;
      updater.quitAndInstall(true, true);
    }); // 묻지 않고 바꾼 뒤 다시 켠다
    ipcMain.handle('launcher:show', () => showWindow());
    ipcMain.handle('sessions:lastOpen', () => trackOpen());
    trackOpen();
    setInterval(trackOpen, 5000);
    startFocusHelper(); // 첫 클릭도 바로 되게 미리 켜 둔다

    ipcMain.handle('project:menu', (e, dirPath) => {
      const win = BrowserWindow.fromWebContents(e.sender);
      return launchMenu(dirPath, win, () => { if (loadSettings().closeOnLaunch) win.close(); });
    });
    ipcMain.handle('project:launch', async (e, dirPaths, remote, resume) => {
      await launchMany(dirPaths, remote, Boolean(resume));
      if (loadSettings().closeOnLaunch) {
        BrowserWindow.fromWebContents(e.sender)?.close();
      }
      return true;
    });

    ipcMain.handle('project:reveal', (_e, dirPath) => (isProjectDir(dirPath) ? shell.openPath(dirPath) : t('폴더를 찾지 못했습니다')));

    ipcMain.handle('code:installed', () => Boolean(findCode()));
    ipcMain.handle('project:code', (_e, dirPath) => {
      const code = findCode();
      if (!code || !isProjectDir(dirPath)) return false;
      const child = spawn(code, [dirPath], { detached: true, stdio: 'ignore' });
      child.on('error', (e) => console.error('VS Code 를 열지 못함:', e));
      child.unref();
      return true;
    });

    ipcMain.handle('dialog:pickFolder', async (e) => {
      const win = BrowserWindow.fromWebContents(e.sender);
      const res = await dialog.showOpenDialog(win, {
        title: t('프로젝트를 찾을 폴더 선택'),
        properties: ['openDirectory']
      });
      return res.canceled ? null : res.filePaths[0];
    });

    ipcMain.handle('dialog:pickImage', async (e) => {
      const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
        title: t('배경 그림 선택'),
        properties: ['openFile'],
        filters: [{ name: t('그림'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp'] }]
      });
      return res.canceled ? null : res.filePaths[0];
    });

    await createTray();
    createWindow();
    createLive(); // 꺼 두었어도 미리 만들어 둔다. 보일지는 live.open 이 정한다
    startUpdates();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  }).catch((err) => reportFatal('런처를 시작하지 못했습니다', err));
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

import './style.css';
import { api, socket } from './api.js';
import { createEditor } from './editor.js';
import { icon, mountIcons } from './icons.js';
import { locate } from './locate.js';
import { analyze } from './manuscript.js';
import { createPreview } from './preview.js';
import { createReviewPanel } from './review.js';
import { createTerminals } from './terminal.js';

const $ = (id) => document.getElementById(id);
const TEXT_FILE = /(\.(tex|bib|sty|cls|bst|txt|md|csv|json|yaml|yml|py|sh|tikz)|latexmkrc)$/i;
const el = (tag, props) => Object.assign(document.createElement(tag), props);

const status = (target, message, isError = false) => {
  target.textContent = message;
  target.classList.toggle('error', isError);
};

let info;
let terminals;
let review;

const preview = createPreview($('pages'), {
  onPage: (text) => ($('page-info').textContent = text),
  onZoom: (text) => ($('zoom-fit').textContent = text),
  onPick: (position) => jumpFromPdf(position),
});
const editor = createEditor($('editor'), {
  onStatus: (message, isError) => status($('save-state'), message, isError),
  onConflict: (value) => ($('conflict').hidden = !value),
  onSaved: () => scheduleCompile(),
  onCompileKey: () => compileNow(true),
  onChange: () => scheduleAnalyze(),
  onSelect: () => updateTarget(),
});

let compileTimer;
let running = false;
let queued = false;

function scheduleCompile() {
  if (!$('auto').checked) return;
  clearTimeout(compileTimer);
  compileTimer = setTimeout(() => compileNow(false), 600);
}

async function compileNow(force) {
  clearTimeout(compileTimer);
  const main = $('main-file').value;
  if (!main) return;
  if (running) return void (queued = true);
  running = true;
  $('compile').classList.add('busy');
  try {
    await editor.save();
    status($('status'), 'コンパイル中…');
    const result = await api('/api/compile', { method: 'POST', body: { main, force } });
    status($('status'), result.ok ? '✓ 完了' : 'エラーがあります', !result.ok);
    $('status').title = result.engine;
    showProblems(result);
    await preview.show(main);
  } catch (err) {
    status($('status'), err.message, true);
  } finally {
    running = false;
    $('compile').classList.remove('busy');
    if (queued) {
      queued = false;
      compileNow(false);
    }
  }
}

function showProblems({ ok, errors, log }) {
  $('log').textContent = log;
  $('error-count').textContent = errors.length;
  $('error-count').hidden = errors.length === 0;
  $('errors').replaceChildren(
    ...errors.map((e) => {
      const li = el('li', { textContent: e.file ? `${e.file}:${e.line} ${e.message}` : e.message });
      if (e.file) {
        li.className = 'jump';
        li.onclick = () => jump(e.file, e.line);
      }
      return li;
    }),
  );
  $('problems').open = !ok;
}

async function jump(path, line) {
  await openFile(path);
  if (editor.path === path) editor.goToLine(line);
}

async function jumpFromPdf({ page, x, y, word }) {
  const query = new URLSearchParams({ main: $('main-file').value, page, x: x.toFixed(2), y: y.toFixed(2) });
  let source;
  try {
    source = await api(`/api/synctex?${query}`);
  } catch (err) {
    return status($('save-state'), err.message, true);
  }
  const target = word ? locate(await manuscriptLines(source.file), source, word.text, word.index) : { ...source, column: 0 };
  await openFile(target.file);
  if (editor.path === target.file) editor.goToLine(target.line, target.column);
}

// 原稿を構成するファイルの内容を、行に分けて返す。
async function manuscriptLines(file) {
  const paths = new Set([file, ...manuscriptFiles]);
  const entries = await Promise.all([...paths].map(async (path) => [path, (await readSource(path))?.split('\n') ?? []]));
  return new Map(entries);
}

async function openFile(path) {
  if (!$('review').hidden) review.close();
  try {
    await editor.open(path);
  } catch (err) {
    return status($('save-state'), err.message, true);
  }
  $('file-name').textContent = path;
  for (const b of $('files').querySelectorAll('button')) b.classList.toggle('active', b.dataset.path === path);
}

function updateTarget() {
  if (!editor.path) return;
  const { start, end, selected } = editor.selectedLines();
  const range = start === end ? `${start} 行目` : `${start}〜${end} 行目`;
  $('target').textContent = `対象: ${editor.path} ${selected ? range : '(ファイル全体)'}`;
}

// ---- 目次と分量 ----

let analyzeTimer;
let analyzeRun = 0;
let count = 0;
let manuscriptFiles = [];

// 開いているファイルは画面上の内容を、それ以外は保存済みの内容を返す。
async function readSource(path) {
  return (
    editor.textOf(path) ??
    api(`/api/file?path=${encodeURIComponent(path)}`).then(
      (file) => file.content,
      () => null,
    )
  );
}

function scheduleAnalyze() {
  clearTimeout(analyzeTimer);
  analyzeTimer = setTimeout(runAnalyze, 400);
}

async function runAnalyze() {
  const main = $('main-file').value;
  if (!main) return;
  const run = ++analyzeRun;
  const result = await analyze(main, readSource);
  if (run !== analyzeRun) return;
  manuscriptFiles = result.files;
  count = result.count;
  showProgress();
  $('outline').replaceChildren(
    ...result.outline.map((item) => {
      const button = el('button', { title: item.title });
      button.style.paddingLeft = `${8 + Math.max(item.level - 1, 0) * 14}px`;
      button.append(el('span', { textContent: item.title }));
      button.onclick = () => jump(item.path, item.line);
      return button;
    }),
  );
  if (!result.outline.length) $('outline').append(el('p', { textContent: '\\section{…} を書くと、ここに並びます。' }));
}

const stored = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};

function showProgress() {
  const key = `progress:${info.root}:${$('main-file').value}`;
  const today = new Date().toLocaleDateString('sv');
  const saved = stored(key, {});
  // その日に最初に開いた時点の分量を基準にして、今日の増減を出す。
  const state = { goal: saved.goal ?? 3000, date: today, base: saved.date === today ? saved.base : count };
  localStorage.setItem(key, JSON.stringify(state));
  const delta = count - state.base;
  $('count').textContent = count.toLocaleString();
  $('goal').textContent = `/ ${state.goal.toLocaleString()} 字・語`;
  $('today').textContent = `今日 ${delta >= 0 ? '+' : '−'}${Math.abs(delta).toLocaleString()}`;
  $('ring').style.setProperty('--ratio', Math.min(100, (count / state.goal) * 100));
  $('progress').onclick = () => {
    const goal = Number(window.prompt('目標の分量 (日本語は文字数、英語は単語数)', state.goal));
    if (Number.isInteger(goal) && goal > 0) {
      localStorage.setItem(key, JSON.stringify({ ...state, goal }));
      showProgress();
    }
  };
}

// ---- ファイル一覧 ----

async function refreshFiles() {
  const files = await api('/api/files');
  const nodes = [];
  let folder = '';
  const visible = files.filter((f) => TEXT_FILE.test(f));
  // 直下のファイルを先に、続けてフォルダごとに並べる。
  const dirOf = (f) => f.slice(0, f.lastIndexOf('/') + 1);
  visible.sort((a, b) => dirOf(a).localeCompare(dirOf(b)) || a.localeCompare(b));
  for (const path of visible) {
    const dir = dirOf(path);
    if (dir !== folder) {
      folder = dir;
      const row = el('div', { className: 'folder' });
      row.innerHTML = icon('folder');
      row.append(dir.slice(0, -1));
      nodes.push(row);
    }
    const button = el('button', { title: path });
    button.dataset.path = path;
    button.innerHTML = icon('file');
    button.append(el('span', { textContent: path.slice(dir.length) }));
    if (dir) button.style.paddingLeft = '22px';
    button.classList.toggle('active', path === editor.path);
    button.onclick = () => openFile(path);
    nodes.push(button);
  }
  $('files').replaceChildren(...nodes);
  const select = $('main-file');
  const tex = files.filter((f) => f.endsWith('.tex'));
  const chosen = select.value || localStorage.getItem('main') || '';
  select.replaceChildren(...tex.map((f) => new Option(f, f)));
  select.value = tex.includes(chosen) ? chosen : (tex.find((f) => /(^|\/)main\.tex$/.test(f)) ?? tex[0] ?? '');
}

function watchChanges() {
  const ws = socket('/ws/events');
  ws.onmessage = async () => {
    await refreshFiles();
    await editor.syncFromDisk();
    await review.refresh();
    scheduleAnalyze();
    scheduleCompile();
  };
  ws.onclose = () => {
    status($('status'), 'サーバーとの接続が切れました', true);
    setTimeout(watchChanges, 2000);
  };
}

function setupLayout() {
  for (const bar of document.querySelectorAll('.splitter')) {
    bar.onpointerdown = (down) => {
      const pane = $(bar.dataset.target);
      const start = pane.offsetWidth;
      bar.setPointerCapture(down.pointerId);
      bar.onpointermove = (move) => {
        const width = Math.max(240, start - (move.clientX - down.clientX));
        document.documentElement.style.setProperty(bar.dataset.var, `${width}px`);
      };
      bar.onpointerup = () => (bar.onpointermove = null);
    };
  }
  for (const [id, name] of [['toggle-side', 'no-side'], ['toggle-ai', 'no-ai']]) {
    $(id).onclick = () => $(id).classList.toggle('off', document.querySelector('main').classList.toggle(name));
  }
}

async function start() {
  mountIcons();
  info = await api('/api/info');
  $('project').textContent = info.name;
  document.title = `${info.name} - LaTeX Editor`;
  terminals = createTerminals({
    tabs: $('tabs'),
    buttons: $('new-term'),
    area: $('terms'),
    welcome: $('welcome'),
    cards: $('agent-cards'),
    agents: info.agents,
    onCount: (n) => {
      $('prompts').hidden = n === 0;
      $('new-term').hidden = n === 0;
    },
  });
  $('new-term').hidden = true;
  for (const button of document.querySelectorAll('[data-prompt]')) {
    button.onclick = async () => {
      if (!editor.path) return;
      await editor.save();
      const { start, end, selected } = editor.selectedLines();
      const lines = start === end ? `${start}` : `${start}〜${end}`;
      const range = selected ? ` の ${lines} 行目` : '';
      terminals.paste(`${editor.path}${range}${button.dataset.prompt}`);
    };
  }
  for (const button of $('toolbar').querySelectorAll('button')) {
    // クリックでエディタの選択が外れないようにする。
    button.onmousedown = (e) => e.preventDefault();
    button.onclick = () => editor.run(button.dataset.cmd);
  }
  const showReview = (visible) => {
    for (const node of [$('editor'), $('toolbar')]) node.hidden = visible;
  };
  review = createReviewPanel({
    panel: $('review'),
    list: $('review-list'),
    host: $('review-diff'),
    button: $('review-open'),
    note: $('review-note'),
    onApplied: async () => {
      await editor.syncFromDisk();
      scheduleAnalyze();
    },
    onClose: () => showReview(false),
    onError: (message) => status($('save-state'), message, Boolean(message)),
  });
  $('review-open').onclick = async () => {
    await editor.save();
    showReview(true);
    await review.open();
  };
  $('accept-file').onclick = () => review.acceptFile();
  $('revert-file').onclick = () => review.revertFile();
  $('review-close').onclick = () => review.close();
  await refreshFiles();
  await review.refresh();
  setupLayout();
  watchChanges();

  $('compile').onclick = () => compileNow(true);
  $('zoom-in').onclick = () => preview.setZoom(0.2);
  $('zoom-out').onclick = () => preview.setZoom(-0.2);
  $('zoom-fit').onclick = () => preview.setZoom(0);
  $('download').onclick = () => preview.download($('main-file').value.split('/').at(-1).replace(/\.tex$/i, '.pdf'));
  $('main-file').onchange = () => {
    localStorage.setItem('main', $('main-file').value);
    scheduleAnalyze();
    compileNow(false);
  };
  $('take-disk').onclick = () => editor.resolveConflict(true);
  $('keep-mine').onclick = () => editor.resolveConflict(false).then(scheduleCompile);
  window.onkeydown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's' && !e.defaultPrevented) {
      e.preventDefault();
      compileNow(true);
    }
  };
  // 画面を閉じるとターミナル内の AI との会話も終了するため、確認を挟む。
  window.onbeforeunload = (e) => {
    if (editor.isDirty() || terminals.count > 0) e.preventDefault();
  };

  if ($('main-file').value) {
    await openFile($('main-file').value);
    await runAnalyze();
    await preview.show($('main-file').value);
    scheduleCompile();
  }
}

start().catch((err) => status($('status'), `開始できません: ${err.message} (起動時に表示された URL から開いてください)`, true));

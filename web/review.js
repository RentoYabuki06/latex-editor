// 基準と現在の内容の差分を表示し、箇所ごと・ファイルごとに採用か取り消しを選ぶ。
import { StreamLanguage, syntaxHighlighting } from '@codemirror/language';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { getOriginalDoc, unifiedMergeView } from '@codemirror/merge';
import { EditorState } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { api } from './api.js';
import { highlight, theme } from './theme.js';

const KIND = { modified: '変更', added: '追加', deleted: '削除' };
const normalize = (s) => (s ?? '').replace(/\r\n?/g, '\n');

export function createReviewPanel({ panel, list, host, button, note, onApplied, onClose, onError }) {
  let changes = [];
  let current = null; // 表示中の { path, before, after, hash }
  let view = null;
  let busy = false;
  let run = 0;

  function controls(type, action) {
    const b = document.createElement('button');
    b.textContent = type === 'accept' ? '採用' : '取り消す';
    b.className = type;
    b.onmousedown = action;
    return b;
  }

  function render() {
    view?.destroy();
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: normalize(current.after),
        extensions: [
          lineNumbers(),
          EditorState.phrases.of({ '$ unchanged lines': '変更のない $ 行を表示' }),
          StreamLanguage.define(stex),
          theme,
          syntaxHighlighting(highlight),
          EditorView.lineWrapping,
          EditorView.editable.of(false),
          unifiedMergeView({
            original: normalize(current.before),
            mergeControls: controls,
            collapseUnchanged: { margin: 3, minSize: 8 },
          }),
          EditorView.updateListener.of((update) => {
            if (update.transactions.some((t) => t.isUserEvent('accept') || t.isUserEvent('revert'))) applyChunk();
          }),
        ],
      }),
    });
  }

  // 箇所ごとの操作後の「基準」と「ファイル」を、サーバーへ反映する。
  function applyChunk() {
    const { before, after } = current;
    const orig = getOriginalDoc(view.state).toString();
    const doc = view.state.doc.toString();
    const restore = (text, raw) => (raw?.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text);
    const missing = before === null || after === null;
    apply(
      missing && orig === '' && (before === null || after === null) ? null : restore(orig, before ?? after),
      missing && doc === '' ? null : restore(doc, after ?? before),
    );
  }

  async function apply(before, after) {
    if (busy) return;
    busy = true;
    const { path, hash } = current;
    try {
      await api(`/api/review/file?path=${encodeURIComponent(path)}`, { method: 'POST', body: { before, after, hash } });
      onError('');
    } catch (err) {
      onError(err.message);
    } finally {
      busy = false;
      current = null;
      await onApplied();
      await refresh();
    }
  }

  async function select(path) {
    const id = ++run;
    const data = await api(`/api/review/file?path=${encodeURIComponent(path)}`);
    if (id !== run) return;
    // 内容が変わっていなければ描き直さず、読んでいる位置を保つ。
    if (current?.path === path && current.hash === data.hash && current.before === data.before) return;
    current = { path, ...data };
    note.textContent =
      data.before === null ? '新しく作られたファイルです。' : data.after === null ? '削除されたファイルです。' : '';
    render();
    mark();
  }

  const mark = () => {
    for (const item of list.children) item.classList.toggle('active', item.dataset.path === current?.path);
  };

  async function refresh() {
    changes = await api('/api/review');
    button.hidden = changes.length === 0;
    button.querySelector('b').textContent = changes.length;
    list.replaceChildren(
      ...changes.map((change) => {
        const item = document.createElement('button');
        item.textContent = `${change.path} (${KIND[change.kind]})`;
        item.dataset.path = change.path;
        item.onclick = () => select(change.path);
        return item;
      }),
    );
    if (panel.hidden) return;
    if (!changes.length) return close();
    await select(changes.some((c) => c.path === current?.path) ? current.path : changes[0].path);
    mark();
  }

  async function open() {
    panel.hidden = false;
    current = null;
    await refresh();
  }

  function close() {
    panel.hidden = true;
    view?.destroy();
    view = current = null;
    onClose();
  }

  return {
    refresh,
    open,
    close,
    acceptFile: () => current && apply(current.after, current.after),
    revertFile: () => current && apply(current.before, current.before),
  };
}

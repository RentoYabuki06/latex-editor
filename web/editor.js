// 1 つの CodeMirror でファイルを切り替え、自動保存と外部変更の取り込みを行う。
import { snippet } from '@codemirror/autocomplete';
import { indentWithTab, redo, undo } from '@codemirror/commands';
import { StreamLanguage, syntaxHighlighting } from '@codemirror/language';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { Annotation, EditorState, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, keymap } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { api } from './api.js';
import { highlight, theme } from './theme.js';

const external = Annotation.define();
const SAVE_DELAY_MS = 800;

// 移動先の行を一時的に強調する。
const setFlash = StateEffect.define();
const flash = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setFlash)) {
        return effect.value === null
          ? Decoration.none
          : Decoration.set([Decoration.line({ class: 'cm-flash' }).range(effect.value)]);
      }
    }
    return value.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

// ツールバーで挿入する雛形。${} の位置にカーソルが移り、選択中の文字列は最初の位置に入る。
const SNIPPETS = {
  section: ['\\section{', '}'],
  bold: ['\\textbf{', '}'],
  italic: ['\\textit{', '}'],
  math: ['$', '$'],
  equation: ['\\begin{equation}\n  ', '\n\\end{equation}'],
  itemize: ['\\begin{itemize}\n  \\item ', '\n\\end{itemize}'],
  figure: ['\\begin{figure}[tbp]\n  \\centering\n  \\includegraphics[width=\\linewidth]{', '}\n  \\caption{}\n  \\label{fig:}\n\\end{figure}'],
  cite: ['\\cite{', '}'],
  ref: ['\\ref{', '}'],
};

export function createEditor(parent, { onStatus, onConflict, onSaved, onCompileKey, onChange, onSelect }) {
  const buffers = new Map(); // path -> { state, hash, saved, conflict }
  let current = null;
  let timer;

  const view = new EditorView({ parent });
  const text = () => view.state.doc.toString();
  const isDirty = () => current !== null && text() !== buffers.get(current).saved;

  const extensions = [
    basicSetup,
    StreamLanguage.define(stex),
    theme,
    flash,
    syntaxHighlighting(highlight),
    EditorView.lineWrapping,
    keymap.of([indentWithTab, { key: 'Mod-s', preventDefault: true, run: () => (onCompileKey(), true) }]),
    EditorView.updateListener.of((update) => {
      if (update.selectionSet || update.docChanged) onSelect();
      if (update.docChanged) onChange();
      if (!update.docChanged || update.transactions.some((t) => t.annotation(external))) return;
      onStatus('未保存');
      clearTimeout(timer);
      timer = setTimeout(save, SAVE_DELAY_MS);
    }),
  ];

  let saving = Promise.resolve();
  function save() {
    clearTimeout(timer);
    saving = saving.then(async () => {
      const path = current;
      const buf = buffers.get(path);
      if (!buf || buf.conflict || !isDirty()) return;
      const content = text();
      try {
        const { hash } = await api(`/api/file?path=${encodeURIComponent(path)}`, {
          method: 'PUT',
          body: { content, baseHash: buf.hash },
        });
        Object.assign(buf, { hash, saved: content });
        onStatus(isDirty() ? '未保存' : '保存済み');
        onSaved(path);
      } catch (err) {
        if (err.status === 409) setConflict(path, true);
        else onStatus(`保存できません: ${err.message}`, true);
      }
    });
    return saving;
  }

  function setConflict(path, value) {
    buffers.get(path).conflict = value;
    if (path === current) onConflict(value);
  }

  // 変わった範囲だけを置き換えて、カーソル位置と取り消し履歴を保つ。
  function replaceContent(next) {
    const prev = text();
    let start = 0;
    while (start < prev.length && start < next.length && prev[start] === next[start]) start++;
    let end = 0;
    while (end < prev.length - start && end < next.length - start && prev.at(-1 - end) === next.at(-1 - end)) end++;
    view.dispatch({
      changes: { from: start, to: prev.length - end, insert: next.slice(start, next.length - end) },
      annotations: external.of(true),
    });
  }

  const load = (path) => api(`/api/file?path=${encodeURIComponent(path)}`);
  // CodeMirror は改行を LF に揃えるため、比較と保存の前に揃える。
  const normalize = (s) => s.replace(/\r\n?/g, '\n');

  async function open(path) {
    if (path === current) return;
    const { content, hash } = await load(path);
    // 読み込みを待つ間に打った文字も保存してから、切り替える。
    await save();
    if (current !== null) buffers.get(current).state = view.state;
    const prev = buffers.get(path);
    const doc = normalize(content);
    // 保存できていない編集は捨てずに復元する。外部でも変わっていれば衝突として扱う。
    const unsaved = prev && (prev.conflict || prev.state.doc.toString() !== prev.saved);
    if (unsaved) {
      view.setState(prev.state);
      prev.conflict ||= prev.hash !== hash;
    } else {
      view.setState(prev?.hash === hash ? prev.state : EditorState.create({ doc, extensions }));
      buffers.set(path, { hash, saved: doc, conflict: false });
    }
    current = path;
    onConflict(buffers.get(path).conflict);
    onStatus(isDirty() ? '未保存' : '');
    onChange();
    onSelect();
  }

  async function syncFromDisk() {
    const path = current;
    if (path === null) return;
    await saving;
    const disk = await load(path).catch(() => null);
    const buf = buffers.get(path);
    if (!disk || path !== current || disk.hash === buf.hash) return;
    if (isDirty()) return setConflict(path, true);
    replaceContent(normalize(disk.content));
    Object.assign(buf, { hash: disk.hash, saved: text() });
    onStatus('外部の変更を読み込みました');
  }

  async function resolveConflict(useDisk) {
    const path = current;
    const disk = await load(path);
    const buf = buffers.get(path);
    buf.hash = disk.hash;
    if (useDisk) {
      replaceContent(normalize(disk.content));
      buf.saved = text();
      onStatus('保存済み');
    } else {
      buf.saved = normalize(disk.content);
    }
    setConflict(path, false);
    await save();
  }

  let flashTimer;
  function goToLine(line, column = 0) {
    const target = view.state.doc.line(Math.min(Math.max(line, 1), view.state.doc.lines));
    const at = target.from + Math.min(column, target.length);
    view.dispatch({
      selection: { anchor: at },
      effects: [EditorView.scrollIntoView(at, { y: 'center' }), setFlash.of(target.from)],
    });
    view.focus();
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => view.dispatch({ effects: setFlash.of(null) }), 1200);
  }

  function run(name) {
    if (current === null) return;
    if (name === 'undo') undo(view);
    else if (name === 'redo') redo(view);
    else {
      const [before, after] = SNIPPETS[name];
      const { from, to } = view.state.selection.main;
      const selected = view.state.sliceDoc(from, to);
      if (selected) {
        view.dispatch({
          changes: { from, to, insert: before + selected + after },
          selection: { anchor: from + before.length, head: from + before.length + selected.length },
        });
      } else {
        // 雛形の記法では { } と \ が特別な意味を持つため、本文側の文字はエスケープする。
        const escape = (text) => text.replace(/[\\{}]/g, '\\$&');
        snippet(`${escape(before)}\${}${escape(after)}`)(view, null, from, to);
      }
    }
    view.focus();
  }

  return {
    open,
    run,
    // 開いているファイルは画面上の内容を返し、それ以外は null を返す。
    textOf: (path) => (path === current ? text() : null),
    selectedLines() {
      const { from, to } = view.state.selection.main;
      const start = view.state.doc.lineAt(from).number;
      const end = view.state.doc.lineAt(to > from ? to - 1 : to).number;
      return { start, end, selected: to > from };
    },
    save,
    syncFromDisk,
    resolveConflict,
    goToLine,
    isDirty,
    get path() {
      return current;
    },
  };
}

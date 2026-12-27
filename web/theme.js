// エディタと差分表示で共通の配色。
import { HighlightStyle } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

export const theme = EditorView.theme({
  '.cm-scroller': { fontFamily: '"SF Mono", Menlo, "Hiragino Kaku Gothic ProN", monospace', lineHeight: '1.75' },
  '.cm-content': { padding: '10px 0', caretColor: '#0f8a5f' },
  '.cm-cursor': { borderLeft: '2px solid #0f8a5f' },
  '.cm-gutters': { background: '#fff', border: 'none', color: '#a5afb9' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 6px 0 12px' },
  '.cm-activeLine': { background: 'rgb(15 138 95 / .05)' },
  '.cm-activeLineGutter': { background: 'transparent', color: '#0f8a5f' },
});

export const highlight = HighlightStyle.define([
  { tag: [t.tagName, t.keyword], color: '#0f7a55', fontWeight: '600' },
  { tag: [t.atom, t.variableName], color: '#2563b8' },
  { tag: [t.number, t.string], color: '#a1540a' },
  { tag: t.comment, color: '#97a3ae', fontStyle: 'italic' },
  { tag: t.bracket, color: '#7b8794' },
]);

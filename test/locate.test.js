import assert from 'node:assert/strict';
import { test } from 'node:test';
import { locate, textAt } from '../web/locate.js';

const files = new Map([
  ['intro.tex', ['\\section{はじめに}', '当たりの多かったマシンを選ぶ．', 'すべてを均等に試し続ける．']],
  ['method.tex', ['\\section{手法}', 'The energy is given by']],
]);
const at = (file, line) => ({ file, line });

test('クリックした文字の行と列を、近くの行から探す', () => {
  assert.deepEqual(locate(files, at('intro.tex', 1), 'すべてを均等に試し続ける．', 4), { file: 'intro.tex', line: 3, column: 4 });
});

test('SyncTeX が隣のファイルを指しても、本文のあるファイルを選ぶ', () => {
  assert.deepEqual(locate(files, at('method.tex', 1), '当たりの多かったマシンを選ぶ．', 6), { file: 'intro.tex', line: 2, column: 6 });
});

test('見つからなければ SyncTeX の行の先頭にする', () => {
  assert.deepEqual(locate(files, at('intro.tex', 2), '図 1', 0), { file: 'intro.tex', line: 2, column: 0 });
});

test('同じ高さの文字片をつなぎ、和文の間の空白を除き、別の段は含めない', () => {
  const item = (str, x, width) => ({ str, x, y: 100, width, height: 10 });
  const items = [item('均 等 に', 10, 30), item('試す', 42, 20), item('右の段', 300, 30)];
  assert.deepEqual(textAt(items, 47, 96), { text: '均等に試す', index: 3 });
  assert.equal(textAt(items, 200, 96), null);
});

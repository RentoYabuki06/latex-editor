import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyze, countText } from '../web/manuscript.js';

test('分量はコマンド、数式、コメント、前文を除いて数える', () => {
  const source = '\\documentclass{article}\n\\title{x}\n\\begin{document}\nHello world, 日本語です。 $E=mc^2$ % note\n\\cite{abc}\\textbf{bold}\n\\end{document}';
  assert.equal(countText(source), 2 + 5 + 1);
});

test('目次は \\input をたどって出現順に並ぶ', async () => {
  const files = {
    'p/main.tex': '\\section{A}\n\\input{sec/b}\n% \\section{no}\n\\subsection{The \\emph{C}}',
    'p/sec/b.tex': '\\section*{B}',
  };
  const { outline } = await analyze('p/main.tex', async (p) => files[p] ?? null);
  assert.deepEqual(outline.map((o) => [o.title, o.path, o.line, o.level]), [
    ['A', 'p/main.tex', 1, 1],
    ['B', 'p/sec/b.tex', 1, 1],
    ['The C', 'p/main.tex', 4, 2],
  ]);
});

test('目次は前文の定義と脚注を含めない', async () => {
  const source = '\\renewenvironment{x}{\\section*{参考文献}}{}\n\\begin{document}\n\\section{手法\\footnotemark[1]}';
  const { outline } = await analyze('main.tex', async () => source);
  assert.deepEqual(outline.map((o) => o.title), ['手法']);
});

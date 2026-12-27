import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { detectEngine, parseErrors, pdfPath } from '../server/compile.js';
import { readText, resolveInside, writeText } from '../server/project.js';

const temp = () => realpathSync(mkdtempSync(path.join(tmpdir(), 'le-')));

test('原稿からエンジンを判定する', () => {
  assert.equal(detectEngine('\\documentclass{article}'), 'pdflatex');
  assert.equal(detectEngine('\\documentclass{ltjsarticle}'), 'lualatex');
  assert.equal(detectEngine('\\documentclass[uplatex,dvipdfmx]{jsarticle}'), 'uplatex');
  assert.equal(detectEngine('\\documentclass{ujarticle}'), 'uplatex');
  assert.equal(detectEngine('\\documentclass{jarticle}'), 'platex');
  assert.equal(detectEngine('\\documentclass{article}\n本文'), 'lualatex');
  assert.equal(detectEngine('\\documentclass{article}\n% 日本語のコメント'), 'pdflatex');
  assert.equal(detectEngine('\\documentclass{article}\n\\usepackage{xcolor,fontspec}\n本文'), 'xelatex');
  assert.equal(detectEngine('\\documentclass{article}\n\\XeTeXlinebreaklocale "ja"\n本文'), 'xelatex');
  assert.equal(detectEngine('\\documentclass{article}\n\\usepackage{fontspec}\n\\directlua{}'), 'lualatex');
  assert.equal(detectEngine('% !TEX program = xelatex\n\\documentclass{article}'), 'xelatex');
});

test('ログからエラーの位置を取り出す', () => {
  const log = './sections/a.tex:12: Undefined control sequence.\n! Emergency stop.\n';
  assert.deepEqual(parseErrors(log), [
    { file: 'sections/a.tex', line: 12, message: 'Undefined control sequence.' },
    { file: null, line: null, message: 'Emergency stop.' },
  ]);
  assert.equal(parseErrors('./main.tex:3: x', 'paper')[0].file, 'paper/main.tex');
  assert.equal(pdfPath('paper/main.tex'), 'paper/.latex-build/main.pdf');
});

test('フォルダの外は扱わない', async () => {
  const root = temp();
  const outside = temp();
  symlinkSync(outside, path.join(root, 'link'));
  symlinkSync(path.join(outside, 'none'), path.join(root, 'dangling'));
  for (const rel of ['../x', '/etc/hosts', 'link/x', 'dangling']) {
    await assert.rejects(resolveInside(root, rel), { status: 403 }, rel);
  }
});

test('外部で変更されたファイルは上書きしない', async () => {
  const root = temp();
  writeFileSync(path.join(root, 'a.tex'), 'one');
  const { hash } = await readText(root, 'a.tex');
  writeFileSync(path.join(root, 'a.tex'), 'changed by AI');
  await assert.rejects(writeText(root, 'a.tex', 'mine', hash), { status: 409 });
  assert.equal((await readText(root, 'a.tex')).content, 'changed by AI');
});

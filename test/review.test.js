import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { hashOf, writeText } from '../server/project.js';
import { createReview } from '../server/review.js';

async function setup() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'le-review-')));
  const file = (name) => path.join(root, name);
  writeFileSync(file('a.tex'), 'one\n');
  return { root, file, review: await createReview(root) };
}

test('エディタでの保存は変更として扱わず、外部の書き換えだけを出す', async () => {
  const { root, file, review } = await setup();
  await review.save('a.tex', () => writeText(root, 'a.tex', 'mine\n', hashOf('one\n')));
  assert.deepEqual(await review.list(), []);
  writeFileSync(file('a.tex'), 'by AI\n');
  assert.deepEqual(await review.list(), [{ path: 'a.tex', kind: 'modified' }]);
  // 未確認の変更がある間の保存では、基準を進めない。
  await review.save('a.tex', () => writeText(root, 'a.tex', 'by AI and me\n', hashOf('by AI\n')));
  assert.equal((await review.get('a.tex')).before, 'mine\n');
});

test('取り消し、採用、古い内容の拒否', async () => {
  const { file, review } = await setup();
  writeFileSync(file('a.tex'), 'by AI\n');
  await assert.rejects(review.apply('a.tex', { before: 'one\n', after: 'one\n', hash: hashOf('stale') }), { status: 409 });
  await review.apply('a.tex', { before: 'one\n', after: 'one\n', hash: hashOf('by AI\n') });
  assert.equal(readFileSync(file('a.tex'), 'utf8'), 'one\n');
  writeFileSync(file('a.tex'), 'two\n');
  await review.apply('a.tex', { before: 'two\n', after: 'two\n', hash: hashOf('two\n') });
  assert.deepEqual(await review.list(), []);
});

test('追加されたファイルは退避し、削除されたファイルは戻せる', async () => {
  const { root, file, review } = await setup();
  writeFileSync(file('new.tex'), 'x');
  rmSync(file('a.tex'));
  assert.deepEqual((await review.list()).map((c) => c.kind), ['deleted', 'added']);
  await review.apply('new.tex', { before: null, after: null, hash: hashOf('x') });
  assert.equal(existsSync(file('new.tex')), false);
  assert.equal(readdirSync(path.join(root, '.latex-build/trash')).length, 1);
  await review.apply('a.tex', { before: 'one\n', after: 'one\n', hash: null });
  assert.equal(readFileSync(file('a.tex'), 'utf8'), 'one\n');
});

test('未確認の変更は、起動し直しても残る', async () => {
  const { root, file, review } = await setup();
  writeFileSync(file('a.tex'), 'by AI\n');
  await review.list();
  const restarted = await createReview(root);
  assert.equal((await restarted.get('a.tex')).before, 'one\n');
});

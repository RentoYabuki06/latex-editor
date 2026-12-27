// 「最後に確認した状態」(基準) を覚えておき、エディタの外 (AI など) で加わった変更を確認できるようにする。
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { BUILD_DIR, HttpError, hashOf, listFiles, resolveInside } from './project.js';

const TRACKED = /(\.(tex|bib|sty|cls|bst|txt|md|csv|json|yaml|yml|py|sh|tikz)|latexmkrc)$/i;
const MAX_BYTES = 2 * 1024 * 1024;

export async function createReview(root) {
  const store = path.join(root, BUILD_DIR, 'review.json');
  const baseline = new Map(); // path -> 基準の内容。null は「基準の時点では存在しない」。
  const ignored = new Set(); // 大きすぎる、UTF-8 でないなど、追跡しないファイル

  // 内容を返す。存在しなければ null、追跡できなければ undefined。
  async function read(rel) {
    const full = await resolveInside(root, rel);
    const stat = await fs.lstat(full).catch(() => null);
    if (!stat) return null;
    if (!stat.isFile() || stat.size > MAX_BYTES) return undefined;
    const buf = await fs.readFile(full);
    const text = buf.toString('utf8');
    return !buf.includes(0) && Buffer.from(text).equals(buf) ? text : undefined;
  }

  const tracked = async () => (await listFiles(root)).filter((f) => TRACKED.test(f));

  // 前回の起動で未確認だった変更は、基準を引き継ぐ。
  const saved = await fs.readFile(store, 'utf8').then(JSON.parse, () => ({}));
  for (const [rel, content] of Object.entries(saved)) baseline.set(rel, content);
  for (const rel of await tracked()) {
    if (baseline.has(rel)) continue;
    const content = await read(rel);
    if (content === undefined) ignored.add(rel);
    else baseline.set(rel, content);
  }

  let queue = Promise.resolve();
  // 基準の更新が交差しないように、操作を 1 つずつ実行する。
  const serial = (task) => {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  };

  async function scan() {
    const changes = [];
    const pending = {};
    for (const rel of [...new Set([...baseline.keys(), ...(await tracked())])].sort()) {
      if (ignored.has(rel)) continue;
      const before = baseline.get(rel) ?? null;
      const after = await read(rel).catch(() => undefined);
      if (after === undefined) continue;
      if (before === after) {
        if (after === null) baseline.delete(rel);
        continue;
      }
      baseline.set(rel, before);
      pending[rel] = before;
      changes.push({ path: rel, kind: before === null ? 'added' : after === null ? 'deleted' : 'modified' });
    }
    await fs.mkdir(path.dirname(store), { recursive: true });
    await fs.writeFile(store, JSON.stringify(pending));
    return changes;
  }

  async function get(rel) {
    const after = await read(rel);
    if (after === undefined || ignored.has(rel)) throw new HttpError(415, 'このファイルは差分を表示できません');
    return { before: baseline.get(rel) ?? null, after, hash: after === null ? null : hashOf(after) };
  }

  // 基準を before に、ファイルを after にする。hash は画面が差分を作ったときのファイルの内容。
  async function apply(rel, { before, after, hash }) {
    const valid = (v) => v === null || typeof v === 'string';
    if (!valid(before) || !valid(after)) throw new HttpError(400, '内容が指定されていません');
    const current = await get(rel);
    if (current.hash !== hash) throw new HttpError(409, '確認中にファイルが変更されました');
    if (after !== current.after) {
      const full = await resolveInside(root, rel);
      if (after === null) {
        // 取り消しで消すファイルは、完全には削除せず退避する。
        const trash = path.join(root, BUILD_DIR, 'trash', `${Date.now()}`, rel);
        await fs.mkdir(path.dirname(trash), { recursive: true });
        await fs.rename(full, trash);
      } else {
        await fs.mkdir(path.dirname(full), { recursive: true });
        await fs.writeFile(full, after);
      }
    }
    baseline.set(rel, before);
    await scan();
  }

  return {
    list: () => serial(scan),
    get: (rel) => serial(() => get(rel)),
    apply: (rel, body) => serial(() => apply(rel, body)),
    // エディタでの保存。未確認の変更がないファイルは、基準も一緒に進める。
    save: (rel, write) =>
      serial(async () => {
        const previous = await read(rel).catch(() => undefined);
        const result = await write();
        if (previous !== undefined && baseline.get(rel) === previous) baseline.set(rel, await read(rel));
        return result;
      }),
  };
}

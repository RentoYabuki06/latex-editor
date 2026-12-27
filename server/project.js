// 開いている原稿フォルダの中だけを読み書きする。
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

export const BUILD_DIR = '.latex-build';
const IGNORED = new Set(['.git', 'node_modules', BUILD_DIR, '.DS_Store']);
const MAX_TEXT_BYTES = 5 * 1024 * 1024;

export const isIgnored = (rel) => rel.split(/[\\/]/).some((part) => IGNORED.has(part));
export const hashOf = (text) => createHash('sha256').update(text).digest('hex');

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// root の外を指すパス (../ やシンボリックリンク経由) を拒否する。root は realpath 済みであること。
export async function resolveInside(root, rel) {
  if (typeof rel !== 'string' || !rel) throw new HttpError(400, 'パスが指定されていません');
  const full = path.resolve(root, rel);
  let probe = full;
  let real;
  // まだ存在しないファイルは、存在する直近の親フォルダで判定する。
  for (;;) {
    try {
      real = await fs.realpath(probe);
      break;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      // リンク先が存在しないシンボリックリンクは、書き込むと外に作られうるので拒否する。
      if (await fs.lstat(probe).catch(() => null)) throw new HttpError(403, 'リンク切れのパスは扱えません');
      probe = path.dirname(probe);
    }
  }
  if (real !== root && !real.startsWith(root + path.sep)) {
    throw new HttpError(403, 'フォルダの外は操作できません');
  }
  return full;
}

export async function listFiles(root, dir = '') {
  const entries = await fs.readdir(path.join(root, dir), { withFileTypes: true });
  const out = [];
  for (const entry of entries) {
    if (IGNORED.has(entry.name)) continue;
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listFiles(root, rel)));
    else if (entry.isFile()) out.push(rel);
    if (out.length > 5000) break;
  }
  return out.sort();
}

export async function readText(root, rel) {
  const full = await resolveInside(root, rel);
  const stat = await fs.stat(full).catch(() => null);
  if (!stat?.isFile()) throw new HttpError(404, 'ファイルがありません');
  if (stat.size > MAX_TEXT_BYTES) throw new HttpError(413, 'ファイルが大きすぎます');
  const buf = await fs.readFile(full);
  if (buf.includes(0)) throw new HttpError(415, 'テキストではないファイルは開けません');
  const content = buf.toString('utf8');
  if (!Buffer.from(content).equals(buf)) {
    throw new HttpError(415, 'UTF-8 ではないファイルは開けません (上書きで文字が壊れるのを防ぐため)');
  }
  return { content, hash: hashOf(content) };
}

// baseHash は画面が最後に読み込んだ内容。ディスク側がそれと違えば、上書きせずに拒否する。
export async function writeText(root, rel, content, baseHash) {
  const full = await resolveInside(root, rel);
  const current = await fs.readFile(full, 'utf8').catch((err) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  if (baseHash !== null && (current === null || hashOf(current) !== baseHash)) {
    throw new HttpError(409, 'ファイルが外部で変更されています');
  }
  await fs.writeFile(full, content);
  return { hash: hashOf(content) };
}

import { execFileSync } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fs, realpathSync, watch } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pty from 'node-pty';
import { WebSocketServer } from 'ws';
import { compile, pdfPath, sourceAt, texEnv } from './compile.js';
import { createReview } from './review.js';
import { HttpError, isIgnored, listFiles, readText, resolveInside, writeText } from './project.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, '../dist');
const root = realpathSync(path.resolve(process.argv[2] ?? path.join(here, '../examples/sample')));
const port = Number(process.env.PORT ?? 4747);
// このサーバーは任意のコマンドを実行できるため、起動ごとの合言葉を知る画面だけを受け付ける。
const token = randomBytes(24).toString('hex');
const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

const tokenOk = (value) =>
  typeof value === 'string' && value.length === token.length && timingSafeEqual(Buffer.from(value), Buffer.from(token));
const originOk = (origin) => !origin || hosts.has(origin.replace(/^http:\/\//, ''));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
};

const which = (cmd) => {
  try {
    execFileSync('/bin/sh', ['-c', `command -v ${cmd}`], { stdio: 'ignore', env: texEnv() });
    return true;
  } catch {
    return false;
  }
};

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 10 * 1024 * 1024) throw new HttpError(413, '送信内容が大きすぎます');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'JSON を解釈できません');
  }
}

const review = await createReview(root);
let compiling = Promise.resolve();

async function api(req, res, url) {
  const send = (data, status = 200) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(data));
  };
  const route = `${req.method} ${url.pathname}`;
  const rel = url.searchParams.get('path');

  if (route === 'GET /api/info') {
    return send({ name: path.basename(root), root, agents: ['claude', 'codex', 'agy'].filter(which) });
  }
  if (route === 'GET /api/files') return send(await listFiles(root));
  if (route === 'GET /api/file') return send(await readText(root, rel));
  if (route === 'PUT /api/file') {
    const { content, baseHash } = await readJson(req);
    if (typeof content !== 'string') throw new HttpError(400, 'content がありません');
    return send(await review.save(rel, () => writeText(root, rel, content, baseHash ?? null)));
  }
  if (route === 'GET /api/review') return send(await review.list());
  if (route === 'GET /api/review/file') return send(await review.get(rel));
  if (route === 'POST /api/review/file') {
    await review.apply(rel, await readJson(req));
    return send({ ok: true });
  }
  if (route === 'POST /api/compile') {
    const { main, force } = await readJson(req);
    // 出力フォルダを共有するので、コンパイルは 1 つずつ実行する。
    const job = compiling.then(() => compile(root, main, { force }));
    compiling = job.catch(() => {});
    return send(await job);
  }
  if (route === 'GET /api/synctex') {
    const number = (name) => Number(url.searchParams.get(name) ?? NaN);
    const position = { page: number('page'), x: number('x'), y: number('y') };
    return send(await sourceAt(root, url.searchParams.get('main') ?? '', position));
  }
  if (route === 'GET /api/pdf') {
    const file = await resolveInside(root, pdfPath(url.searchParams.get('main') ?? ''));
    const data = await fs.readFile(file).catch(() => null);
    if (!data) throw new HttpError(404, 'PDF がまだありません');
    res.writeHead(200, { 'content-type': 'application/pdf', 'cache-control': 'no-store' });
    return res.end(data);
  }
  throw new HttpError(404, '不明な API です');
}

async function serveStatic(res, url) {
  const file = path.join(dist, path.normalize(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(dist + path.sep)) throw new HttpError(403, '不正なパスです');
  const data = await fs.readFile(file).catch(() => null);
  if (!data) throw new HttpError(404, 'Not found');
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
  res.end(data);
}

const server = http.createServer(async (req, res) => {
  try {
    // Host の確認は、別のドメイン名を 127.0.0.1 に向ける攻撃 (DNS リバインディング) を防ぐ。
    if (!hosts.has(req.headers.host)) throw new HttpError(403, '不正な Host です');
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith('/api/')) {
      if (!originOk(req.headers.origin) || !tokenOk(req.headers['x-token'])) throw new HttpError(401, '認証できません');
      await api(req, res, url);
    } else {
      await serveStatic(res, url);
    }
  } catch (err) {
    if (!err.status) console.error(err);
    res.writeHead(err.status ?? 500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
  }
});

const events = new WebSocketServer({ noServer: true });
const terminals = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost');
  const wss = { '/ws/events': events, '/ws/term': terminals }[url.pathname];
  if (!wss || !hosts.has(req.headers.host) || !originOk(req.headers.origin) || !tokenOk(url.searchParams.get('token'))) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, url));
});

// サーバーを別の AI の中から起動した場合に、その AI 固有の環境変数を引き継がない。
function terminalEnv() {
  const env = { ...texEnv(), TERM: 'xterm-256color', COLORTERM: 'truecolor' };
  delete env.max_print_line;
  for (const key of Object.keys(env)) {
    if (/^(npm_|CLAUDECODE$|CLAUDE_CODE_(ENTRYPOINT|SESSION_ID|CHILD_SESSION)$)/.test(key)) delete env[key];
  }
  env.LANG ??= 'ja_JP.UTF-8';
  return env;
}

terminals.on('connection', (ws, url) => {
  const agent = url.searchParams.get('agent');
  const shell = pty.spawn(process.env.SHELL || '/bin/zsh', ['-l'], {
    cwd: root,
    cols: 80,
    rows: 24,
    env: terminalEnv(),
  });
  shell.onData((data) => ws.readyState === ws.OPEN && ws.send(data));
  shell.onExit(() => ws.close());
  if (['claude', 'codex', 'agy'].includes(agent)) shell.write(`${agent}\r`);
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);
    if (msg.type === 'input') shell.write(msg.data);
    if (msg.type === 'resize' && msg.cols > 0 && msg.rows > 0) shell.resize(msg.cols, msg.rows);
  });
  ws.on('close', () => shell.kill());
});

let pending = new Set();
let flush;
watch(root, { recursive: true }, (_type, filename) => {
  if (!filename || isIgnored(filename)) return;
  pending.add(filename.split(path.sep).join('/'));
  clearTimeout(flush);
  flush = setTimeout(() => {
    const message = JSON.stringify({ type: 'changed', paths: [...pending] });
    pending = new Set();
    review.list().catch((err) => console.error(err));
    for (const ws of events.clients) ws.send(message);
  }, 200);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`原稿フォルダ: ${root}`);
  console.log(`ブラウザで開いてください: http://127.0.0.1:${port}/#token=${token}`);
});

// latexmk (必要な回数だけ TeX を実行する道具) を呼び出して PDF を作る。
import { execFile, spawn } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { BUILD_DIR, HttpError, isIgnored, resolveInside } from './project.js';

const TIMEOUT_MS = 180_000;

export function detectEngine(source) {
  const magic = source.match(/^%\s*!TEX\s+(?:TS-)?program\s*=\s*([A-Za-z]+)/im)?.[1].toLowerCase();
  if (['pdflatex', 'lualatex', 'xelatex', 'uplatex', 'platex'].includes(magic)) return magic;

  const code = source.replace(/(^|[^\\])%.*$/gm, '$1');
  const cls = code.match(/\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]+)\}/);
  const options = cls?.[1] ?? '';
  const name = cls?.[2].trim() ?? '';

  if (/^ltj|^jlreq$/.test(name) && !/uplatex|platex/.test(options)) return 'lualatex';
  if (/luatexja/.test(code)) return 'lualatex';
  if (/uplatex/.test(options) || /^uj/.test(name)) return 'uplatex';
  if (/^(j|tj)(article|report|book|s(article|report|book))$/.test(name) || /platex/.test(options)) return 'platex';
  if (/\\directlua\b/.test(code)) return 'lualatex';
  // XeTeX 専用の命令 (\XeTeXcharclass など) と、フォントを指定するパッケージは XeLaTeX で組む。
  if (/\\XeTeX[a-z]+/.test(code) || /\\usepackage\s*(\[[^\]]*\])?\s*\{[^}]*\b(fontspec|xeCJK)\b[^}]*\}/.test(code)) {
    return 'xelatex';
  }
  if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(code)) return 'lualatex';
  return 'pdflatex';
}

function engineArgs(engine) {
  if (engine === 'pdflatex') return ['-pdf'];
  if (engine === 'lualatex') return ['-lualatex'];
  if (engine === 'xelatex') return ['-xelatex'];
  const bib = engine === 'uplatex' ? 'upbibtex' : 'pbibtex';
  const index = engine === 'uplatex' ? 'upmendex' : 'mendex';
  return [
    '-pdfdvi',
    '-e', `$latex='${engine} %O %S'`,
    '-e', `$bibtex='${bib} %O %B'`,
    '-e', `$makeindex='${index} %O -o %D %S'`,
    '-e', `$dvipdf='dvipdfmx %O -o %D %S'`,
  ];
}

export function parseErrors(log, mainDir = '') {
  const errors = [];
  const seen = new Set();
  const add = (file, line, message) => {
    const key = `${file}:${line}:${message}`;
    if (!seen.has(key)) {
      seen.add(key);
      errors.push({ file, line, message });
    }
  };
  for (const text of log.split('\n')) {
    const located = text.match(/^(\.?\/?[^:()]+\.(?:tex|sty|cls|bib|bbl)):(\d+): (.*)$/);
    if (located) {
      add(path.posix.join(mainDir, located[1]), Number(located[2]), located[3]);
    } else if (text.startsWith('! ')) {
      add(null, null, text.slice(2));
    }
  }
  return errors.slice(0, 100);
}

// MacTeX を入れた直後は PATH に含まれないことがあるため、標準の場所を足す。
export const texEnv = () => ({
  ...process.env,
  PATH: `${process.env.PATH}:/Library/TeX/texbin`,
  max_print_line: '1000',
});

export async function compile(root, main, { force = false } = {}) {
  const full = await resolveInside(root, main);
  const source = await fs.readFile(full, 'utf8');
  // 原稿に latexmkrc (latexmk の設定ファイル) があれば、エンジンの指定はそれに任せる。
  const cwd = path.dirname(full);
  const hasRc = ['latexmkrc', '.latexmkrc'].some((f) => existsSync(path.join(cwd, f)));
  const engine = hasRc ? 'latexmkrc' : detectEngine(source);
  const args = [
    ...(hasRc ? [] : engineArgs(engine)),
    ...(force ? ['-g'] : []),
    '-interaction=nonstopmode',
    '-file-line-error',
    '-synctex=1',
    `-outdir=${BUILD_DIR}`,
    path.basename(full),
  ];

  const { code, output } = await new Promise((resolve) => {
    let output = '';
    // detached にして、時間切れのときは latexmk が起動した TeX もまとめて止める。
    const child = spawn('latexmk', args, { cwd, env: texEnv(), detached: true });
    const timer = setTimeout(() => {
      output += `\n! ${TIMEOUT_MS / 1000} 秒を超えたため中断しました\n`;
      process.kill(-child.pid, 'SIGKILL');
    }, TIMEOUT_MS);
    const collect = (chunk) => {
      output = (output + chunk).slice(-400_000);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', (err) => {
      clearTimeout(timer);
      const hint = err.code === 'ENOENT' ? 'latexmk が見つかりません。TeX を導入してください (README を参照)' : err.message;
      resolve({ code: -1, output: `! ${hint}\n` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });

  const mainDir = path.posix.dirname(main);
  return {
    ok: code === 0,
    engine,
    log: output,
    errors: parseErrors(output, mainDir === '.' ? '' : mainDir),
  };
}

export function pdfPath(main) {
  const name = path.posix.basename(main).replace(/\.tex$/i, '.pdf');
  return path.posix.join(path.posix.dirname(main), BUILD_DIR, name);
}

// PDF 上の位置 (ページと、左上からの pt) に対応する原稿のファイルと行を返す。
export async function sourceAt(root, main, { page, x, y }) {
  if (![page, x, y].every(Number.isFinite)) throw new HttpError(400, '位置が指定されていません');
  const pdf = await resolveInside(root, pdfPath(main));
  const cwd = path.dirname(await resolveInside(root, main));
  const output = await new Promise((resolve) => {
    execFile('synctex', ['edit', '-o', `${page}:${x}:${y}:${pdf}`], { env: texEnv(), timeout: 10_000 }, (err, stdout) =>
      resolve(err ? '' : stdout),
    );
  });
  const input = output.match(/^Input:(.*)$/m)?.[1];
  const line = Number(output.match(/^Line:(\d+)$/m)?.[1]);
  if (!input || !line) throw new HttpError(404, 'この位置に対応する原稿が見つかりません');
  const file = path.relative(root, path.resolve(cwd, input)).split(path.sep).join('/');
  // TeX 本体のファイルや自動生成ファイル (参考文献の .bbl など) は編集対象にしない。
  if (file.startsWith('..') || isIgnored(file)) throw new HttpError(404, 'この部分は自動生成のため、原稿に対応する行がありません');
  return { file, line };
}

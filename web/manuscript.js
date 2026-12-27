// 原稿の解析 (目次と分量)。画面の部品に依存しないので、Node でもテストできる。
const stripComments = (s) => s.replace(/(^|[^\\])%.*$/gm, '$1');

// 本文の分量: 日本語は文字数、英語は単語数を数える。コマンド、数式、前文は除く。
export function countText(source) {
  let s = stripComments(source);
  const begin = s.indexOf('\\begin{document}');
  if (begin >= 0) s = s.slice(begin);
  s = s
    .replace(/\\end\{document\}[\s\S]*$/, ' ')
    .replace(/\\begin\{(equation|align|gather|multline|eqnarray|verbatim|lstlisting|tikzpicture)(\*?)\}[\s\S]*?\\end\{\1\2\}/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|(?<!\\)\$[^$]*\$/g, ' ')
    .replace(/\\(begin|end|input|include|cite[a-z]*|[a-zA-Z]*ref|label|includegraphics|bibliography(style)?|usepackage|documentclass)\*?(\[[^\]]*\])*\{[^}]*\}/g, ' ')
    .replace(/\\[a-zA-Z]+\*?|\\./g, ' ');
  const japanese = s.match(/[\u3040-\u30ff\u3400-\u9fff々]/g)?.length ?? 0;
  const english = s.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g)?.length ?? 0;
  return japanese + english;
}

const LEVELS = { part: 0, chapter: 0, section: 1, subsection: 2, subsubsection: 3 };

// メインファイルから \input と \include をたどり、出現順に見出しと分量を集める。
export async function analyze(main, read) {
  const base = main.includes('/') ? main.slice(0, main.lastIndexOf('/') + 1) : '';
  const outline = [];
  const seen = new Set();
  let count = 0;

  async function visit(path) {
    if (seen.has(path)) return;
    seen.add(path);
    const source = await read(path);
    if (source === null) return;
    count += countText(source);
    const pattern = /\\(part|chapter|section|subsection|subsubsection)\*?\s*(?:\[[^\]]*\])?\{((?:[^{}]|\{[^{}]*\})*)\}|\\(?:input|include)\{([^}]+)\}/g;
    const code = source.split('\n').map(stripComments);
    // 前文にある定義内の \section は、目次に含めない。
    const bodyStart = code.findIndex((line) => line.includes('\\begin{document}'));
    for (const [index, line] of code.entries()) {
      if (index < bodyStart) continue;
      for (const [, command, title, child] of line.matchAll(pattern)) {
        if (child) {
          const file = child.trim().replace(/^\.\//, '');
          await visit(base + (/\.[a-z]+$/i.test(file) ? file : `${file}.tex`));
        } else {
          const plain = title
            .replace(/\\(footnote(mark|text)?|thanks|label)(\[[^\]]*\])?(\{(?:[^{}]|\{[^{}]*\})*\})?/g, '')
            .replace(/\\[a-zA-Z]+\*?|[{}$]/g, '').trim();
          outline.push({ path, line: index + 1, level: LEVELS[command], title: plain });
        }
      }
    }
  }

  await visit(main);
  return { outline, count, files: [...seen] };
}

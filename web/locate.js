// SyncTeX が返すのは行までで、段落単位のずれや、\input で分けた隣のファイルを指すことがある。
// そこで、クリックした位置の文字列を原稿から探して補う。
const RANGE = 15;

// files は Map(path -> 行の配列)。source は SyncTeX が返した { file, line } (line は 1 始まり)。
// text はクリックした PDF の行、index はその中でクリックした文字の位置。
export function locate(files, source, text, index) {
  const near = [];
  const far = [];
  const own = files.get(source.file) ?? [];
  for (let d = 0; d <= RANGE; d++) {
    for (const n of d ? [source.line + d, source.line - d] : [source.line]) {
      if (n >= 1 && n <= own.length) near.push([source.file, n, own[n - 1]]);
    }
  }
  for (const [file, lines] of files) {
    lines.forEach((line, i) => {
      if (file !== source.file || Math.abs(i + 1 - source.line) > RANGE) far.push([file, i + 1, line]);
    });
  }
  // 長く一致する文字列ほど信頼できるので、長い順に試す。
  for (let length = 12; length >= 2; length--) {
    // 短い文字列は離れた場所にも偶然現れるので、SyncTeX の行の近くだけを探す。
    for (const candidates of length >= 6 ? [near, far] : [near]) {
      for (let before = 0; before < length; before++) {
        const start = index - before;
        const snippet = start < 0 ? '' : text.slice(start, start + length);
        if (snippet.length < length || !snippet.trim()) continue;
        if (length < 4 && /^[\x00-\x7f]*$/.test(snippet)) continue;
        for (const [file, line, content] of candidates) {
          const column = content.indexOf(snippet);
          if (column >= 0) return { file, line, column: column + before };
        }
      }
    }
  }
  return { ...source, column: 0 };
}

// 半角文字は全角の半分ほどの幅として数える。
const widthOf = (char) => (char.charCodeAt(0) < 0x2000 ? 0.5 : 1);

function charAt(str, ratio) {
  const chars = [...str];
  let rest = ratio * chars.reduce((sum, c) => sum + widthOf(c), 0);
  let offset = 0;
  for (const c of chars.slice(0, -1)) {
    rest -= widthOf(c);
    if (rest < 0) break;
    offset += c.length;
  }
  return offset;
}

// PDF の文字片 (左上原点の x, y, 幅, 高さ) から、クリックした行の文字列と文字位置を作る。
export function textAt(items, x, y) {
  const hit = items.find((i) => x >= i.x && x <= i.x + i.width && y >= i.y - i.height && y <= i.y + i.height * 0.3);
  if (!hit) return null;
  // 日本語は 1 行が細かく分かれるため、同じ高さで隣り合う文字片をつなぐ。段組の別の段はつながない。
  const row = items.filter((i) => Math.abs(i.y - hit.y) < hit.height * 0.3).sort((a, b) => a.x - b.x);
  const gap = hit.height * 1.5;
  let from = row.indexOf(hit);
  let to = from;
  while (from > 0 && row[from].x - (row[from - 1].x + row[from - 1].width) < gap) from--;
  while (to < row.length - 1 && row[to + 1].x - (row[to].x + row[to].width) < gap) to++;
  let text = '';
  let index = 0;
  for (const item of row.slice(from, to + 1)) {
    if (item === hit) index = text.length + charAt(item.str, (x - item.x) / item.width);
    text += item.str;
  }
  // XeLaTeX の PDF では和文の間に空白が入ることがある。原稿にはないので取り除く。
  const spaces = /(?<=[^\x00-\x7f]) +| +(?=[^\x00-\x7f])/g;
  const removedBefore = [...text.matchAll(spaces)].reduce(
    (sum, m) => sum + Math.max(0, Math.min(m[0].length, index - m.index)),
    0,
  );
  return { text: text.replace(spaces, ''), index: index - removedBefore };
}

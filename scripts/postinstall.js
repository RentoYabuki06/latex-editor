import { chmodSync, cpSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// node-pty の同梱バイナリは実行権限が欠けて展開されることがあり、その場合ターミナルを起動できない。
const prebuilds = 'node_modules/node-pty/prebuilds';
if (existsSync(prebuilds)) {
  for (const dir of readdirSync(prebuilds)) {
    const helper = join(prebuilds, dir, 'spawn-helper');
    if (existsSync(helper)) chmodSync(helper, 0o755);
  }
}

// PDF.js が日本語フォントなどを表示するときに読むデータを、配信対象へ複製する。
for (const name of ['cmaps', 'standard_fonts', 'wasm']) {
  cpSync(join('node_modules/pdfjs-dist', name), join('web/public/pdfjs', name), { recursive: true });
}

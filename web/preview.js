import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { api } from './api.js';
import { textAt } from './locate.js';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const EMPTY = '<div class="empty"><strong>ここに論文が現れます</strong>「コンパイル」を押すと PDF を作ります。</div>';

export function createPreview(container, { onPage, onZoom, onPick }) {
  let data = null;
  let zoom = 1;
  let latest = 0;
  let renderedWidth = 0;

  async function render() {
    const run = ++latest;
    if (!data) return;
    // PDF.js は渡したバッファを手放すので、毎回複製を渡す。
    const loading = pdfjs.getDocument({
      data: data.slice(0),
      cMapUrl: '/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      wasmUrl: '/pdfjs/wasm/',
    });
    try {
      const doc = await loading.promise;
      const pages = [];
      renderedWidth = container.clientWidth;
      const width = Math.max(renderedWidth - 40, 240) * zoom;
      for (let n = 1; n <= doc.numPages && run === latest; n++) {
        const page = await doc.getPage(n);
        const scale = width / page.getViewport({ scale: 1 }).width;
        const viewport = page.getViewport({ scale: scale * devicePixelRatio });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.style.width = `${width}px`;
        await page.render({ canvas, viewport }).promise;
        // クリックした場所の文字を調べられるように、文字の位置を左上原点の pt で持たせる。
        const base = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        canvas.page = {
          number: n,
          width: base.width,
          items: content.items
            .filter((item) => item.str && item.width > 0)
            .map((item) => {
              const [x, y] = base.convertToViewportPoint(item.transform[4], item.transform[5]);
              return { str: item.str, x, y, width: item.width, height: item.height || Math.abs(item.transform[3]) };
            }),
        };
        canvas.title = 'クリックで原稿の該当箇所へ移動';
        pages.push(canvas);
      }
      // 描き終えてから入れ替えて、読んでいた位置を保つ。
      if (run === latest) {
        const top = container.scrollTop;
        container.replaceChildren(...pages);
        container.scrollTop = top;
        report();
      }
    } finally {
      await loading.destroy();
    }
  }

  function report() {
    const pages = [...container.querySelectorAll('canvas')];
    const middle = container.getBoundingClientRect().top + container.clientHeight / 2;
    const current = pages.filter((p) => p.getBoundingClientRect().top < middle).length;
    onPage(pages.length ? `${Math.max(current, 1)} / ${pages.length} ページ` : '');
  }

  container.addEventListener('scroll', report);
  container.addEventListener('click', (event) => {
    const canvas = event.target.closest('canvas');
    if (!canvas?.page) return;
    const box = canvas.getBoundingClientRect();
    const scale = canvas.page.width / box.width;
    const x = (event.clientX - box.left) * scale;
    const y = (event.clientY - box.top) * scale;
    onPick({ page: canvas.page.number, x, y, word: textAt(canvas.page.items, x, y) });
  });
  let timer;
  new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => container.clientWidth !== renderedWidth && render(), 200);
  }).observe(container);

  return {
    async show(main) {
      try {
        data = await api(`/api/pdf?main=${encodeURIComponent(main)}`);
      } catch (err) {
        data = null;
        latest++;
        if (err.status === 404) container.innerHTML = EMPTY;
        else container.textContent = err.message;
        onPage('');
        return;
      }
      await render();
    },
    setZoom(step) {
      zoom = step === 0 ? 1 : Math.min(3, Math.max(0.5, zoom + step));
      onZoom(`${Math.round(zoom * 100)}%`);
      render();
    },
    download(name) {
      if (!data) return;
      const url = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
      Object.assign(document.createElement('a'), { href: url, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  };
}

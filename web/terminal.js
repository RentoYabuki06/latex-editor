import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { socket } from './api.js';

const LABELS = { shell: 'シェル', claude: 'Claude', codex: 'Codex', agy: 'Antigravity' };

const THEME = {
  background: '#111b22', foreground: '#d5dee4', cursor: '#3ddc97', selectionBackground: '#2c4a58',
  black: '#1b2a33', red: '#ff7b72', green: '#3ddc97', yellow: '#e8c468', blue: '#6cb6ff', magenta: '#d3a4f9', cyan: '#5fd4d6', white: '#d5dee4',
};

export function createTerminals({ tabs, buttons, area, welcome, cards, agents, onCount }) {
  const sessions = new Set();
  let active = null;

  function activate(session) {
    for (const s of sessions) {
      s.el.hidden = s !== session;
      s.tab.classList.toggle('active', s === session);
    }
    active = session;
    session.fit.fit();
    session.term.focus();
  }

  function open(agent) {
    const el = Object.assign(document.createElement('div'), { className: 'term' });
    const tab = Object.assign(document.createElement('div'), { className: 'tab' });
    const label = Object.assign(document.createElement('button'), { textContent: LABELS[agent] });
    const close = Object.assign(document.createElement('button'), { textContent: '×', title: '終了する' });
    tab.append(label, close);
    area.append(el);
    tabs.append(tab);
    welcome.hidden = true;

    const term = new Terminal({
      fontSize: 12.5,
      lineHeight: 1.15,
      fontFamily: '"SF Mono", Menlo, monospace',
      scrollback: 5000,
      cursorBlink: true,
      theme: THEME,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fit.fit();

    const ws = socket('/ws/term', { agent });
    const send = (msg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));
    const session = { el, tab, term, fit };
    sessions.add(session);
    ws.onopen = () => send({ type: 'resize', cols: term.cols, rows: term.rows });
    ws.onmessage = (e) => term.write(e.data);
    ws.onclose = () => term.write('\r\n[終了しました]\r\n');
    term.onData((data) => send({ type: 'input', data }));
    term.onResize(({ cols, rows }) => send({ type: 'resize', cols, rows }));

    label.onclick = () => activate(session);
    close.onclick = () => {
      ws.close();
      term.dispose();
      el.remove();
      tab.remove();
      sessions.delete(session);
      const next = [...sessions].at(-1);
      if (next) activate(next);
      else active = null;
      welcome.hidden = sessions.size > 0;
      onCount(sessions.size);
    };
    activate(session);
    onCount(sessions.size);
  }

  for (const agent of [...agents, 'shell']) {
    const button = Object.assign(document.createElement('button'), { textContent: `+ ${LABELS[agent]}` });
    button.onclick = () => open(agent);
    buttons.append(button);
    const card = Object.assign(document.createElement('button'), {
      textContent: agent === 'shell' ? 'シェルを開く' : `${LABELS[agent]} と書く`,
    });
    card.onclick = () => open(agent);
    cards.append(card);
  }

  new ResizeObserver(() => {
    if (!area.offsetWidth) return;
    for (const s of sessions) if (!s.el.hidden) s.fit.fit();
  }).observe(area);

  return {
    // 貼り付けるだけで実行はしない。内容を確認して Enter を押すのは利用者。
    paste(text) {
      active?.term.paste(text.replace(/[\x00-\x1f\x7f]/g, ''));
      active?.term.focus();
    },
    get count() {
      return sessions.size;
    },
  };
}

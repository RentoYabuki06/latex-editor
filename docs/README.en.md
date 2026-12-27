# latex-editor

[日本語](../README.md) · English

A LaTeX editor that runs on your Mac, built for writing papers in conversation with AI. **Source, PDF and AI sit side by side, and you review every AI edit as a diff before keeping it.** Your manuscript stays in a folder on your Mac.

The user interface is currently in Japanese only.

![File list and outline on the left, editor and PDF preview in the middle, AI panel on the right, with word count and today's progress at the top](images/overview.png)

## Features

- **Bring your own AI** — Claude Code, Codex or Antigravity CLI starts inside the window, in your manuscript folder, with your existing login and settings.
- **Review before you keep** — accept or revert each change.
- **Faster requests** — select text, press a button, and get a request with the file name and line numbers filled in. Nothing is sent until you press Return.
- **Click the PDF to edit** — click a sentence in the preview to jump to that spot in the source.
- **See your progress** — manuscript length, goal and today's increase (Japanese characters plus English words).
- **Japanese and English** — picks pdfLaTeX, LuaLaTeX, XeLaTeX, upLaTeX or pLaTeX from the source.

## Install

Requires macOS, Node.js 22.13 or later, and TeX.

```sh
brew install --cask mactex-no-gui
git clone https://github.com/RentoYabuki06/latex-editor.git
cd latex-editor
npm install
npm start -- examples/showcase
```

Open the `http://127.0.0.1:4747/#token=…` URL printed in the terminal. Replace `examples/showcase` with your own manuscript folder. Press Ctrl+C to quit. Install and sign in to `claude`, `codex` or `agy` separately if you want AI assistance.

## Reviewing AI changes

When a file changes outside the editor, a review button appears. Red is before, green is after.

![Two rewritten sentences shown in red and green with accept and revert buttons](images/review.png)

Changes are compared with the last reviewed state, so edits from a shell or `git pull` show up too. **If you edit a file that has unreviewed changes, your edits join the diff and reverting can remove them.** Files the AI created are moved to `.latex-build/trash/` when reverted.

## Asking the AI

![A request with file name and line numbers pasted into the input line](images/prompts.png)

*This image pastes the request into a plain shell so that the text is visible.*

## Compile errors

Click an error to jump to the line.

<p align="center">
  <img src="images/errors.png" width="380" alt="An undefined command reported with its file and line below the editor">
</p>

To choose an engine, start the main file with `% !TEX program = xelatex` (or `pdflatex`, `lualatex`, `uplatex`, `platex`). A `latexmkrc` next to the main file takes precedence. `Makefile` is not read.

## Security and data

- The server accepts connections from the same Mac only and checks a per-launch token and the request origin. Do not share the URL with the token.
- The editor itself sends nothing outside. When you use an AI, what it reads goes to that service.
- A `latexmkrc` can run arbitrary code. Do not open folders you do not trust.
- Point it at a folder dedicated to one manuscript, not your home or Downloads folder.

## Status

Tested on macOS 26.6.2 (Apple Silicon) with Node.js 26.13.1, MacTeX 2026 and Google Chrome. Editing and reviewing were verified with Claude Code. Codex and Antigravity CLI have launch buttons but their editing flow is not verified. Linux and Windows are untested.

// Variant 2, "Dock": editor-first. Task is one strip, the editor fills the width,
// results live in a bottom dock that opens on run. The lesson slides in from the right.
import { stage, esc, bar, wireBar, wireEditor, wireTabs, run, lastResult, summary, logsHtml, taskNote, runKey, state } from './shared.js';

if (state.dock === undefined) state.dock = false;

function tests(r) {
  if (!r) return '<p class="pb-quiet">Press Run tests to check your function.</p>';
  if (r.error) return `<div class="v2-row no"><span class="m">✗</span><div>${esc(r.error)}</div></div>`;
  return r.results.map((x) =>
    `<div class="v2-row ${x.ok ? 'ok' : 'no'}"><span class="m">${x.ok ? '✓' : '✗'}</span><div>${esc(x.l)}${x.ok ? '' : `<code>got ${esc(x.got)} · expected ${esc(x.want)}</code>`}</div></div>`).join('');
}
const consoleOut = (r) => (r?.logs?.length ? logsHtml(r) : '<p class="pb-quiet">Nothing logged yet. Add <code>console.log(…)</code> to your function to see values here.</p>');
const status = (r) => {
  if (!r) return '<span class="pb-quiet">Not run yet</span>';
  const s = summary(r);
  return `<span class="v2-status ${s.cls}">${s.cls === 'ok' ? '✓' : '✗'} ${s.text}</span>`;
};

export default {
  html() {
    const s = stage(), r = lastResult();
    return `<div class="pb v2" data-dock="${state.dock ? 'open' : 'closed'}">
<div class="v2-main">
${bar()}
<div class="v2-strip">
  <p class="v2-prompt"><b>${esc(s.title)}.</b> ${s.task.prompt} <span class="note">${taskNote(s)}</span></p>
  <div class="v2-strip-btns">
    <button class="btn ghost" data-act="hint" aria-expanded="false" aria-controls="v2-reveal">Hint</button>
    <button class="btn ghost" data-act="sol" aria-expanded="false" aria-controls="v2-reveal">Solution</button>
    <button class="btn ghost" data-act="lesson" aria-haspopup="dialog">Lesson</button>
  </div>
  <div id="v2-reveal" class="v2-reveal" hidden></div>
</div>
<div class="v2-editor">
  <pre class="v2-gutter" aria-hidden="true"></pre>
  <textarea class="v2-ed" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Your code"></textarea>
</div>
<section class="v2-dock" aria-label="Results">
  <div class="v2-dock-head">
    <div class="v2-tabs" role="tablist" aria-label="Results">
      <button role="tab" id="v2-t-tests" aria-controls="v2-p-tests" aria-selected="true" tabindex="0">Tests</button>
      <button role="tab" id="v2-t-log" aria-controls="v2-p-log" aria-selected="false" tabindex="-1">Console${r?.logs?.length ? ` <small>${r.logs.length}</small>` : ''}</button>
    </div>
    <div class="v2-head-status" aria-live="polite">${status(r)}</div>
    <span class="pb-grow"></span>
    <button class="btn ghost v2-small" data-act="reset">Start over</button>
    <button class="btn go v2-small" data-act="run">Run tests <kbd>${runKey}</kbd></button>
    <button class="v2-toggle" data-act="dock" aria-expanded="${state.dock}" aria-label="Show results">▴</button>
  </div>
  <div class="v2-dock-body">
    <div role="tabpanel" id="v2-p-tests" aria-labelledby="v2-t-tests">${tests(r)}</div>
    <div role="tabpanel" id="v2-p-log" aria-labelledby="v2-t-log" hidden>${consoleOut(r)}</div>
  </div>
</section>
</div>
<div class="v2-scrim" data-act="close"></div>
<aside class="v2-drawer" role="dialog" aria-modal="true" aria-labelledby="v2-d-title">
  <div class="v2-drawer-head"><h2 id="v2-d-title">Lesson: ${esc(s.title)}</h2><button class="btn ghost v2-small" data-act="close">Close</button></div>
  <div class="v2-drawer-body learn">${s.learn}</div>
</aside>
</div>`;
  },
  init(root, rerender) {
    wireBar(root, rerender);
    const pb = root.querySelector('.pb'), main = root.querySelector('.v2-main');
    const ed = root.querySelector('.v2-ed'), gutter = root.querySelector('.v2-gutter');
    const reveal = root.querySelector('#v2-reveal'), drawer = root.querySelector('.v2-drawer');
    const toTab = wireTabs(root.querySelector('.v2-tabs'));

    const lines = () => {
      const n = ed.value.split('\n').length;
      gutter.textContent = Array.from({ length: n }, (_, k) => k + 1).join('\n');
      gutter.scrollTop = ed.scrollTop;
    };
    ed.addEventListener('input', lines);
    ed.addEventListener('scroll', () => (gutter.scrollTop = ed.scrollTop));

    const setDock = (open) => {
      state.dock = open;
      pb.dataset.dock = open ? 'open' : 'closed';
      const t = root.querySelector('.v2-toggle');
      t.setAttribute('aria-expanded', open);
      t.setAttribute('aria-label', open ? 'Hide results' : 'Show results');
    };

    const go = async () => {
      root.querySelector('.v2-head-status').innerHTML = '<span class="pb-quiet">Running…</span>';
      const r = await run(ed.value);
      root.querySelector('#v2-p-tests').innerHTML = tests(r);
      root.querySelector('#v2-p-log').innerHTML = consoleOut(r);
      root.querySelector('#v2-t-log').innerHTML = `Console${r.logs?.length ? ` <small>${r.logs.length}</small>` : ''}`;
      root.querySelector('.v2-head-status').innerHTML = status(r);
      setDock(true);
      toTab('v2-t-tests');
      root.querySelector('.v2-dock').scrollIntoView({ block: 'nearest' }); // phones: the dock is below the editor
    };
    wireEditor(ed, go);
    lines();

    let opener = null;
    const openDrawer = (from) => {
      opener = from;
      pb.dataset.drawer = 'open';
      main.inert = true;
      drawer.querySelector('[data-act=close]').focus({ preventScroll: true });
    };
    const closeDrawer = () => {
      if (pb.dataset.drawer !== 'open') return;
      pb.dataset.drawer = '';
      main.inert = false;
      opener?.focus();
    };
    drawer.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });

    let shown = null;
    const toggleReveal = (which, btn) => {
      const s = stage();
      root.querySelectorAll('[data-act=hint],[data-act=sol]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
      if (shown === which) { shown = null; reveal.hidden = true; return; }
      shown = which;
      btn.setAttribute('aria-expanded', 'true');
      reveal.innerHTML = which === 'hint'
        ? `<p>${esc(s.task.hint)}</p>`
        : `<p class="note">Try on your own first. Reading a solution after a real attempt teaches the most.</p><pre>${esc(s.task.solution)}</pre><button class="btn ghost v2-small" data-act="use">Put this in the editor</button>`;
      reveal.hidden = false;
    };

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const a = b.dataset.act, s = stage();
      if (a === 'run') go();
      if (a === 'dock') setDock(!state.dock);
      if (a === 'hint' || a === 'sol') toggleReveal(a, b);
      if (a === 'lesson') openDrawer(b);
      if (a === 'close') closeDrawer();
      if (a === 'reset' || a === 'use') { ed.value = a === 'use' ? s.task.solution : s.task.starter; ed.dispatchEvent(new Event('input')); ed.focus(); }
    });
  },
};

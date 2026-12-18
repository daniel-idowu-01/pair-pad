// Variant 1, "Split": task left (Task | Lesson tabs), editor right, results directly under the editor.
import { stage, esc, bar, wireBar, wireEditor, wireTabs, run, lastResult, summary, logsHtml, taskNote, runKey, state, N } from './shared.js';

function results(r) {
  if (!r) return '<p class="pb-quiet">Run the tests to see how your function does.</p>';
  const s = summary(r);
  if (r.error) return `<p class="pb-sum ${s.cls}">${s.text}</p><div class="res no"><span class="m">✗</span><div>${esc(r.error)}</div></div>${logsHtml(r)}`;
  return `<p class="pb-sum ${s.cls}">${r.results.every((x) => x.ok) ? '✓ ' : ''}${s.text}</p>` + r.results.map((x) =>
    `<div class="res ${x.ok ? 'ok' : 'no'}"><span class="m">${x.ok ? '✓' : '✗'}</span><div>${esc(x.l)}${x.ok ? '' : `<code>got ${esc(x.got)} · expected ${esc(x.want)}</code>`}</div></div>`).join('') + logsHtml(r);
}

export default {
  html() {
    const s = stage();
    return `<div class="pb v1">
${bar({ dots: true })}
<div class="v1-split">
  <section class="v1-left">
    <div class="v1-tabs" role="tablist" aria-label="Task and lesson">
      <button role="tab" id="v1-t-task" aria-controls="v1-p-task" aria-selected="true" tabindex="0">Task</button>
      <button role="tab" id="v1-t-lesson" aria-controls="v1-p-lesson" aria-selected="false" tabindex="-1">Lesson</button>
    </div>
    <div class="v1-scroll">
      <div role="tabpanel" id="v1-p-task" aria-labelledby="v1-t-task">
        <div class="kick">Stage ${state.i + 1} of ${N} · Build it</div>
        <h2 class="v1-title">${esc(s.title)}</h2>
        <p class="v1-prompt">${s.task.prompt}</p>
        <p class="note">${taskNote(s)}</p>
        <details><summary>Show a hint</summary><p>${esc(s.task.hint)}</p></details>
        <details><summary>Show a solution</summary><p class="note">Try on your own first. Reading a solution after a real attempt teaches the most.</p><pre>${esc(s.task.solution)}</pre><button class="btn ghost" data-act="sol">Put this in the editor</button></details>
      </div>
      <div role="tabpanel" id="v1-p-lesson" aria-labelledby="v1-t-lesson" class="learn" hidden>${s.learn}</div>
    </div>
  </section>
  <section class="v1-right" aria-label="Your code">
    <textarea class="v1-ed" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Your code"></textarea>
    <div class="v1-actions">
      <button class="btn go" data-act="run">Run tests <kbd>${runKey}</kbd></button>
      <button class="btn ghost" data-act="reset">Start over</button>
    </div>
    <div class="v1-out" aria-live="polite">${results(lastResult())}</div>
  </section>
</div>
</div>`;
  },
  init(root, rerender) {
    wireBar(root, rerender);
    wireTabs(root.querySelector('.v1-tabs'), () => (root.querySelector('.v1-scroll').scrollTop = 0));
    const ed = root.querySelector('.v1-ed'), out = root.querySelector('.v1-out');
    const go = async () => {
      out.innerHTML = '<p class="pb-quiet">Running…</p>';
      out.innerHTML = results(await run(ed.value));
      out.scrollTop = 0;
      out.scrollIntoView({ block: 'nearest' }); // on narrow screens the panel can sit below the fold
    };
    wireEditor(ed, go);
    root.addEventListener('click', (e) => {
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (a === 'run') go();
      if (a === 'reset') { ed.value = stage().task.starter; ed.dispatchEvent(new Event('input')); ed.focus(); }
      if (a === 'sol') { ed.value = stage().task.solution; ed.dispatchEvent(new Event('input')); ed.focus(); }
    });
  },
};

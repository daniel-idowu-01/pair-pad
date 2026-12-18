// Variant 3, "Checklist": one reading column. The tests are listed before you run them,
// and each one is marked in place. The progress sidebar stays.
import { STAGES, stage, esc, bar, wireBar, wireEditor, run, lastResult, summary, logsHtml, taskNote, runKey, state, N, isDone, setStage } from './shared.js';

function checklist(s, r) {
  const res = r && !r.error ? r.results : null;
  const rows = s.task.tests.map((t, k) => {
    const x = res?.[k];
    const cls = !x ? 'wait' : x.ok ? 'ok' : 'no';
    const mark = !x ? '' : x.ok ? '✓' : '✗';
    return `<li class="v3-check ${cls}"><span class="v3-box" aria-hidden="true">${mark}</span><div><span>${esc(t.l)}</span>${x && !x.ok ? `<code>got ${esc(x.got)} · expected ${esc(x.want)}</code>` : ''}<span class="pb-sr">${!x ? 'not run' : x.ok ? 'passed' : 'failed'}</span></div></li>`;
  }).join('');
  const passed = res ? res.filter((x) => x.ok).length : 0;
  const head = !r ? `Your function has to pass these ${s.task.tests.length} tests` : r.error ? 'Your code did not run' : `${summary(r).cls === 'ok' ? '✓ ' : ''}${passed} of ${res.length} passing`;
  const err = r?.error ? `<div class="res no"><span class="m">✗</span><div>${esc(r.error)}</div></div>` : '';
  const logs = r?.logs?.length ? `<details open><summary>console.log output</summary>${logsHtml(r)}</details>` : '';
  return `<h3 class="v3-head ${r ? summary(r).cls : ''}">${head}</h3>${err}<ul class="v3-list">${rows}</ul>${logs}`;
}

function side() {
  const rows = STAGES.map((t, j) => `<tr class="${j === state.i ? 'cur' : ''}"><td><button data-stage="${j}">${j + 1}. ${esc(t.stop)}</button></td><td class="c"><span class="tick ${isDone(j) ? 'y' : ''}">${isDone(j) ? '✓' : ''}</span></td></tr>`).join('');
  const done = STAGES.filter((_, j) => isDone(j)).length;
  return `<h2>Your progress</h2><p>${done} of ${N} stages built.</p><table><thead><tr><th>Stage</th><th class="c">Built</th></tr></thead><tbody>${rows}</tbody></table>`;
}

export default {
  html() {
    const s = stage();
    return `<div class="pb v3">
${bar()}
<div class="v3-page">
  <main class="v3-main">
    <div class="kick">Stage ${state.i + 1} of ${N} · Build it</div>
    <h2 class="v3-title">${esc(s.title)}</h2>
    <div class="task"><p>${s.task.prompt}</p><p class="note">${taskNote(s)}</p></div>
    <textarea class="v3-ed" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Your code"></textarea>
    <div class="btns">
      <button class="btn go" data-act="run">Run tests <kbd>${runKey}</kbd></button>
      <button class="btn ghost" data-act="reset">Start over</button>
    </div>
    <section class="v3-results" aria-live="polite">${checklist(s, lastResult())}</section>
    <details><summary>Show a hint</summary><p>${esc(s.task.hint)}</p></details>
    <details><summary>Show a solution</summary><p class="note">Try on your own first. Reading a solution after a real attempt teaches the most.</p><pre>${esc(s.task.solution)}</pre><button class="btn ghost" data-act="sol">Put this in the editor</button></details>
    <details><summary>Read the lesson again</summary><div class="learn">${s.learn}</div></details>
  </main>
  <aside class="v3-side">${side()}</aside>
</div>
</div>`;
  },
  init(root, rerender) {
    wireBar(root, rerender);
    const ed = root.querySelector('.v3-ed'), out = root.querySelector('.v3-results');
    const go = async () => {
      out.classList.add('running');
      const r = await run(ed.value);
      out.classList.remove('running');
      out.innerHTML = checklist(stage(), r);
      out.scrollIntoView({ block: 'nearest' });
    };
    wireEditor(ed, go);
    document.addEventListener('proto:saved', () => root.querySelector('.v3-side') && (root.querySelector('.v3-side').innerHTML = side()));
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act],[data-stage]');
      if (!b) return;
      if (b.dataset.stage !== undefined) { setStage(+b.dataset.stage); rerender(); scrollTo(0, 0); return; }
      const a = b.dataset.act;
      if (a === 'run') go();
      if (a === 'reset') { ed.value = stage().task.starter; ed.dispatchEvent(new Event('input')); ed.focus(); }
      if (a === 'sol') { ed.value = stage().task.solution; ed.dispatchEvent(new Event('input')); ed.focus(); }
    });
  },
};

// Page logic: draws the stage route, the lesson/quiz/build tabs and the
// progress table, and reacts to clicks. Content lives in ./stages/,
// test running in ./runner.js and saving in ./progress.js.

import STAGES from './stages/index.js';
import { runTests, checkRules } from './runner.js';
import { store, blankProgress } from './progress.js';

const N = STAGES.length;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---- State ----------------------------------------------------------------

const P = {}; // progress per stage id
STAGES.forEach((s) => (P[s.id] = blankProgress(s.quiz.length)));
let cur = 0;
let tab = 'learn';

const prog = (i) => P[STAGES[i].id];
const quizRight = (i) => prog(i).quiz.filter((a, j) => a === STAGES[i].quiz[j].a).length;
const parts = (i) => [prog(i).read, quizRight(i) === STAGES[i].quiz.length, prog(i).passed];
const isDone = (i) => parts(i).every(Boolean);

// ---- Saving ---------------------------------------------------------------

const saveTimers = {};
function save(i, { soon = false } = {}) {
  const id = STAGES[i].id;
  clearTimeout(saveTimers[id]);
  const write = () => store.save(id, P[id])
    .then(() => setSave(store.label))
    .catch(() => setSave('Could not save your progress'));
  if (soon) saveTimers[id] = setTimeout(write, 1500);
  else write();
}
const setSave = (t) => ($('save').textContent = t);

// ---- Rendering ------------------------------------------------------------

function header() {
  let steps = 0, right = 0, built = 0, questions = 0;
  STAGES.forEach((s, i) => {
    const p = parts(i);
    steps += p.filter(Boolean).length;
    right += quizRight(i);
    questions += s.quiz.length;
    if (p[2]) built++;
  });
  const pct = Math.round((steps / (N * 3)) * 100);
  $('pct').textContent = pct + '%';
  $('pbar').style.width = pct + '%';
  $('sDone').textContent = STAGES.filter((_, i) => isDone(i)).length;
  $('sTotal').textContent = N;
  $('sQuiz').textContent = `${right} of ${questions}`;
  $('sBuilt').textContent = `${built} of ${N}`;
}

function route() {
  $('route').innerHTML = STAGES.map((s, i) => {
    const c = isDone(i) ? 'done' : parts(i).some(Boolean) ? 'part' : '';
    return `<button class="stop ${c} ${i === cur ? 'on' : ''}" data-i="${i}" aria-label="Stage ${i + 1}: ${esc(s.title)}"><span class="dot">${isDone(i) ? '✓' : i + 1}</span><span>${esc(s.stop)}</span></button>`;
  }).join('');
}

function side() {
  const tick = (v) => `<span class="tick ${v ? 'y' : ''}">${v ? '✓' : ''}</span>`;
  $('tbl').innerHTML = STAGES.map((s, i) => {
    const p = parts(i), r = quizRight(i);
    const quiz = p[1] ? tick(1) : r ? `${r}/${s.quiz.length}` : tick(0);
    return `<tr class="${i === cur ? 'cur' : ''}"><td><button data-i="${i}">${i + 1}. ${esc(s.stop)}</button></td><td class="c">${tick(p[0])}</td><td class="c">${quiz}</td><td class="c">${tick(p[2])}</td></tr>`;
  }).join('');

  const nx = STAGES.findIndex((_, i) => !isDone(i));
  if (nx < 0) {
    $('next').innerHTML = '<b>Every stage done</b>You have worked through the whole book. Try the stages again without the hints.';
    return;
  }
  const p = parts(nx);
  const what = !p[0] ? 'Read the lesson' : !p[1] ? 'Get every quiz answer right' : 'Pass the build tests';
  $('next').innerHTML = `<b>Next up: stage ${nx + 1}</b>${what} for ${esc(STAGES[nx].title)}.`;
}

function tabs() {
  const p = parts(cur);
  ['learn', 'quiz', 'build'].forEach((t, j) => {
    const b = $('t-' + t);
    b.setAttribute('aria-selected', t === tab);
    b.querySelector('small')?.remove();
    if (p[j]) b.insertAdjacentHTML('beforeend', '<small>✓</small>');
  });
}

function learnPane(s, p) {
  return `<div class="learn">${s.learn}</div>
<div class="btns"><button class="btn ${p.read ? '' : 'go'}" id="markRead">${p.read ? '✓ Marked as read' : 'I read this, go to the quiz'}</button></div>`;
}

function quizPane(s, p) {
  const qs = s.quiz.map((q, j) => {
    const a = p.quiz[j];
    const opts = q.o.map((o, m) => {
      const cls = a === null ? '' : m === q.a ? 'right' : m === a ? 'wrong' : '';
      return `<button class="opt ${cls}" data-q="${j}" data-m="${m}" ${a === null ? '' : 'disabled'}>${esc(o)}</button>`;
    }).join('');
    const why = a === null ? '' : `<p class="why"><b>${a === q.a ? 'Correct.' : 'Not quite.'}</b> ${esc(q.why)}</p>`;
    return `<div class="q"><h3>${j + 1}. ${esc(q.q)}</h3>${opts}${why}</div>`;
  }).join('');
  const retry = p.quiz.some((a) => a !== null) ? '<button class="btn ghost" id="retry">Try the quiz again</button>' : '';
  const onward = quizRight(cur) === s.quiz.length ? '<button class="btn go" id="toBuild">Go build it</button>' : '';
  return `${qs}<div class="btns">${retry}${onward}</div>`;
}

function buildPane(s, p) {
  const t = s.task;
  return `<div class="task"><p>${t.prompt}</p><p class="note">Keep the function name <code>${esc(t.fn)}</code>. ${t.noLoops ? 'Loops are not allowed in this one. ' : ''}You can use <code>console.log</code>; its output shows below the results. Press Ctrl+Enter to run.</p></div>
<textarea id="ed" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Your code"></textarea>
<div class="btns"><button class="btn go" id="run">Run tests</button><button class="btn ghost" id="reset">Start over</button></div>
<details><summary>Show a hint</summary><p>${esc(t.hint)}</p></details>
<details><summary>Show a solution</summary><p class="note">Try on your own first. Reading a solution after a real attempt teaches the most.</p><pre>${esc(t.solution)}</pre><button class="btn ghost" id="useSol">Put this in the editor</button></details>
<div id="out">${p.passed ? '<p class="sum">✓ You passed this one. Run it again any time.</p>' : ''}</div>`;
}

function pane() {
  const s = STAGES[cur], p = prog(cur);
  const html = { learn: learnPane, quiz: quizPane, build: buildPane }[tab](s, p);
  $('pane').innerHTML = html;
  if (tab === 'build') $('ed').value = p.code ?? s.task.starter;
}

function render() {
  const s = STAGES[cur];
  $('kick').textContent = `Stage ${cur + 1} of ${N} · Chapter ${s.ch}`;
  $('title').textContent = s.title;
  $('sub').textContent = s.sub;
  document.title = `${s.title} · DSA practice path`;
  header(); route(); side(); tabs(); pane();
  document.querySelector('.stop.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

const refreshProgress = () => { header(); route(); side(); tabs(); };

// ---- Navigation: each stage has its own address, e.g. /#binary-search ------

function go(i, t = 'learn') {
  cur = i;
  tab = t;
  if (location.hash !== '#' + STAGES[i].id) history.replaceState(null, '', '#' + STAGES[i].id);
  render();
}

function fromHash() {
  const i = STAGES.findIndex((s) => '#' + s.id === location.hash);
  const next = STAGES.findIndex((_, j) => !isDone(j));
  cur = i >= 0 ? i : next >= 0 ? next : 0;
}

// ---- Running code ---------------------------------------------------------

const show = (html) => ($('out').innerHTML = html);
const fail = (msg) => `<div class="res no"><span class="m">✗</span><div>${esc(msg)}</div></div>`;

async function run() {
  const i = cur, s = STAGES[i], p = prog(i), code = $('ed').value;
  p.code = code;
  p.tries++;
  const broken = checkRules(s.task, code);
  if (broken) { show(fail(broken)); save(i); return; }

  show('<p class="note">Running…</p>');
  const r = await runTests(s.task, code);
  if (i !== cur || tab !== 'build') return; // the learner moved on

  const logs = r.logs.length ? `<details open><summary>console.log output</summary><pre class="logs">${esc(r.logs.join('\n'))}</pre></details>` : '';
  if (r.error) { show(fail(r.error) + logs); save(i); return; }

  const ok = r.results.filter((x) => x.ok).length;
  const all = ok === r.results.length;
  const wasPassed = p.passed;
  if (all) p.passed = true;
  const summary = all ? `✓ All ${ok} tests passed. Stage built!` : `${ok} of ${r.results.length} tests passed. Keep going.`;
  show(`<p class="sum">${summary}</p>` + r.results.map((x) =>
    `<div class="res ${x.ok ? 'ok' : 'no'}"><span class="m">${x.ok ? '✓' : '✗'}</span><div>${esc(x.l)}${x.ok ? '' : `<code>got ${esc(x.got)} · expected ${esc(x.want)}</code>`}</div></div>`
  ).join('') + logs);
  save(i);
  if (all && !wasPassed) refreshProgress();
}

// ---- Events ---------------------------------------------------------------

document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const s = STAGES[cur], p = prog(cur);

  if (b.dataset.i !== undefined) return go(+b.dataset.i);
  if (b.dataset.t) { tab = b.dataset.t; tabs(); pane(); return; }

  switch (b.id) {
    case 'markRead':
      if (!p.read) { p.read = true; save(cur); }
      go(cur, 'quiz');
      $('title').scrollIntoView({ block: 'start' });
      return;
    case 'retry':
      p.quiz = Array(s.quiz.length).fill(null);
      save(cur); render();
      return;
    case 'toBuild':
      tab = 'build'; tabs(); pane();
      return;
    case 'run':
      run();
      return;
    case 'reset':
      $('ed').value = s.task.starter; p.code = null; save(cur); show('');
      return;
    case 'useSol':
      $('ed').value = s.task.solution; p.code = s.task.solution; save(cur); $('ed').focus();
      return;
  }

  if (b.dataset.q !== undefined) {
    const j = +b.dataset.q;
    if (p.quiz[j] !== null) return;
    p.quiz[j] = +b.dataset.m;
    save(cur);
    refreshProgress(); pane();
  }
});

document.addEventListener('keydown', (e) => {
  const t = e.target;
  if (t.id === 'ed' && e.key === 'Tab' && !e.shiftKey) {
    e.preventDefault();
    t.setRangeText('  ', t.selectionStart, t.selectionEnd, 'end');
  }
  if (t.id === 'ed' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    run();
  }
  if (t.closest?.('.route') && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    e.preventDefault();
    go(Math.max(0, Math.min(N - 1, cur + (e.key === 'ArrowRight' ? 1 : -1))));
    document.querySelector('.stop.on')?.focus();
  }
});

document.addEventListener('input', (e) => {
  if (e.target.id !== 'ed') return;
  prog(cur).code = e.target.value;
  save(cur, { soon: true });
});

addEventListener('hashchange', () => { fromHash(); tab = 'learn'; render(); });

// ---- Theme: same choice and storage key as pair-pad.xyz (src/lib/theme.ts) --

const THEME_KEY = 'pair-pad-theme';
function showTheme() {
  const light = document.documentElement.dataset.theme === 'light';
  $('theme').textContent = light ? 'dark mode' : 'light mode';
  $('theme').setAttribute('aria-pressed', light);
}
$('theme').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem(THEME_KEY, next); } catch { /* still switches for this visit */ }
  showTheme();
});
showTheme();

// ---- Start ----------------------------------------------------------------

(async () => {
  try {
    const saved = await store.load();
    STAGES.forEach((s) => {
      const v = saved[s.id];
      if (!v) return;
      const fresh = blankProgress(s.quiz.length);
      P[s.id] = { ...fresh, ...v, quiz: fresh.quiz.map((_, j) => v.quiz?.[j] ?? null) };
    });
    setSave(store.label);
  } catch {
    setSave('Could not load saved progress');
  }
  fromHash();
  render();
})();

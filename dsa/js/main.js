// Page logic: draws the stage route, the lesson/quiz tabs, the progress table
// and Build mode, and reacts to clicks. Content lives in ./stages/,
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
let tab = 'learn';   // 'learn' or 'quiz', on the stage page
let build = false;   // true while Build mode is shown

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

// ---- Rendering: the stage page ---------------------------------------------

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
  const [what, to] = !p[0] ? ['Read the lesson', 'learn'] : !p[1] ? ['Get every quiz answer right', 'quiz'] : ['Pass the build tests', 'build'];
  $('next').innerHTML = `<button data-i="${nx}" data-go="${to}"><b>Next up: stage ${nx + 1}</b>${what} for ${esc(STAGES[nx].title)}. →</button>`;
}

function tabs() {
  const p = parts(cur);
  ['learn', 'quiz', 'build'].forEach((t, j) => {
    const b = $('t-' + t);
    if (t !== 'build') {
      b.setAttribute('aria-selected', t === tab);
      b.tabIndex = t === tab ? 0 : -1;
    }
    b.querySelector('small')?.remove();
    if (p[j]) b.insertAdjacentHTML('beforeend', '<small>✓</small>');
  });
  $('pane').setAttribute('aria-labelledby', 't-' + tab);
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
  const onward = quizRight(cur) === s.quiz.length ? '<button class="btn go" data-go="build">Go build it →</button>' : '';
  return `${qs}<div class="btns">${retry}${onward}</div>`;
}

function pane() {
  const s = STAGES[cur], p = prog(cur);
  $('pane').innerHTML = (tab === 'quiz' ? quizPane : learnPane)(s, p);
}

// ---- Rendering: Build mode ------------------------------------------------

function buildBar() {
  $('bmStage').innerHTML = STAGES.map((s, i) => `<option value="${i}" ${i === cur ? 'selected' : ''}>Stage ${i + 1}: ${esc(s.title)}</option>`).join('');
  $('bmDots').innerHTML = STAGES.map((_, i) => `<i class="${isDone(i) ? 'done' : parts(i).some(Boolean) ? 'part' : ''} ${i === cur ? 'on' : ''}"></i>`).join('');
}

function buildTab(which) {
  ['task', 'lesson'].forEach((t) => {
    const on = t === which;
    $('bt-' + t).setAttribute('aria-selected', on);
    $('bt-' + t).tabIndex = on ? 0 : -1;
    $('bp-' + t).hidden = !on;
  });
  $('bmScroll').scrollTop = 0;
}

function buildView() {
  const s = STAGES[cur], p = prog(cur), t = s.task;
  buildBar();
  $('bp-task').innerHTML = `<div class="kick">Stage ${cur + 1} of ${N} · Build it</div>
<h2 class="bm-title">${esc(s.title)}</h2>
<p class="bm-prompt">${t.prompt}</p>
<p class="note">Keep the function name <code>${esc(t.fn)}</code>. ${t.noLoops ? 'Loops are not allowed in this one. ' : ''}You can use <code>console.log</code>; its output shows with the results.</p>
<details><summary>Show a hint</summary><p>${esc(t.hint)}</p></details>
<details><summary>Show a solution</summary><p class="note">Try on your own first. Reading a solution after a real attempt teaches the most.</p><pre>${esc(t.solution)}</pre><button class="btn ghost" id="useSol">Put this in the editor</button></details>`;
  $('bp-lesson').innerHTML = s.learn;
  buildTab('task');
  $('ed').value = p.code ?? t.starter;
  show(p.passed ? '<p class="sum ok">✓ You passed this one. Run it again any time.</p>' : '<p class="note">Run the tests to see how your function does.</p>');
}

// ---- Rendering: everything ------------------------------------------------

function render() {
  const s = STAGES[cur];
  document.title = `${build ? 'Build: ' : ''}${s.title} · DSA practice path`;
  for (const el of document.querySelectorAll('body > header, body > nav, body > main, body > footer')) el.hidden = build;
  $('build').hidden = !build;
  if (build) { buildView(); scrollTo(0, 0); return; }
  $('kick').textContent = `Stage ${cur + 1} of ${N} · Chapter ${s.ch}`;
  $('title').textContent = s.title;
  $('sub').textContent = s.sub;
  header(); route(); side(); tabs(); pane();
  document.querySelector('.stop.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

const refreshProgress = () => { header(); route(); side(); tabs(); buildBar(); };

// ---- Navigation: each stage has its own address --------------------------
// /#binary-search is the lesson and quiz, /#binary-search/build is Build mode.

const hashFor = (i, b) => '#' + STAGES[i].id + (b ? '/build' : '');

function go(i, t = 'learn') {
  const toBuild = t === 'build';
  const modeChanged = toBuild !== build;
  cur = i;
  build = toBuild;
  if (!toBuild) tab = t;
  const h = hashFor(i, toBuild);
  // Entering or leaving Build mode adds a history entry, so Back returns to where you were.
  if (location.hash !== h) history[modeChanged ? 'pushState' : 'replaceState'](null, '', h);
  render();
}

function fromHash() {
  const [id, mode] = location.hash.slice(1).split('/');
  const i = STAGES.findIndex((s) => s.id === id);
  const next = STAGES.findIndex((_, j) => !isDone(j));
  cur = i >= 0 ? i : next >= 0 ? next : 0;
  build = i >= 0 && mode === 'build';
  tab = 'learn';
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
  if (i !== cur || !build) return; // the learner moved on

  const logs = r.logs.length ? `<details open><summary>console.log output</summary><pre class="logs">${esc(r.logs.join('\n'))}</pre></details>` : '';
  if (r.error) { show(fail(r.error) + logs); save(i); return; }

  const ok = r.results.filter((x) => x.ok).length;
  const all = ok === r.results.length;
  const wasPassed = p.passed;
  if (all) p.passed = true;
  const summary = all ? `✓ All ${ok} tests passed. Stage built!` : `${ok} of ${r.results.length} tests passed. Keep going.`;
  show(`<p class="sum ${all ? 'ok' : ''}">${summary}</p>` + r.results.map((x) =>
    `<div class="res ${x.ok ? 'ok' : 'no'}"><span class="m">${x.ok ? '✓' : '✗'}</span><div>${esc(x.l)}${x.ok ? '' : `<code>got ${esc(x.got)} · expected ${esc(x.want)}</code>`}</div></div>`
  ).join('') + logs);
  $('out').scrollTop = 0;
  $('out').scrollIntoView({ block: 'nearest' }); // on narrow screens the results sit below the editor
  save(i);
  if (all && !wasPassed) refreshProgress();
}

// ---- Events ---------------------------------------------------------------

document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const s = STAGES[cur], p = prog(cur);

  if (b.dataset.i !== undefined) return go(+b.dataset.i, b.dataset.go);
  if (b.dataset.go) return go(cur, b.dataset.go);
  if (b.dataset.t) { tab = b.dataset.t; tabs(); pane(); return; }
  if (b.dataset.bt) return buildTab(b.dataset.bt);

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
    case 'bmBack':
      go(cur, 'learn');
      return;
    case 'run':
      run();
      return;
    case 'reset':
      $('ed').value = s.task.starter; p.code = null; save(cur); show(''); $('ed').focus();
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

$('bmStage').addEventListener('change', (e) => go(+e.target.value, 'build'));

document.addEventListener('keydown', (e) => {
  const t = e.target;
  if (t.id === 'ed' && e.key === 'Tab' && !e.shiftKey) {
    e.preventDefault();
    t.setRangeText('  ', t.selectionStart, t.selectionEnd, 'end');
    t.dispatchEvent(new Event('input', { bubbles: true }));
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
  // Tab lists (WAI-ARIA tabs pattern): arrows, Home and End move to a tab and open it.
  const list = t.closest?.('[role=tablist]');
  if (list && t.getAttribute('role') === 'tab') {
    const all = [...list.querySelectorAll('[role=tab]')], k = all.indexOf(t);
    const to = { ArrowRight: (k + 1) % all.length, ArrowLeft: (k - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    all[to].click();
    all[to].focus();
  }
});

document.addEventListener('input', (e) => {
  if (e.target.id !== 'ed') return;
  prog(cur).code = e.target.value;
  save(cur, { soon: true });
});

addEventListener('hashchange', () => { fromHash(); render(); });
addEventListener('popstate', () => { fromHash(); render(); });

// ---- Theme: same choice and storage key as pair-pad.xyz (src/lib/theme.ts) --

const THEME_KEY = 'pair-pad-theme';
function showTheme() {
  const light = document.documentElement.dataset.theme === 'light';
  for (const b of document.querySelectorAll('[data-theme-toggle]')) {
    b.textContent = light ? 'dark mode' : 'light mode';
    b.setAttribute('aria-pressed', light);
  }
}
for (const b of document.querySelectorAll('[data-theme-toggle]')) b.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem(THEME_KEY, next); } catch { /* still switches for this visit */ }
  showTheme();
});
showTheme();

$('runKey').textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘↵' : 'Ctrl+↵';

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

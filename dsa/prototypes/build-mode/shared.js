// Prototype only. Shared state and helpers for the three Build-mode variants.
// Uses the real stages and test runner; never writes saved progress or the theme setting.

import STAGES from '../../js/stages/index.js';
import { runTests, checkRules } from '../../js/runner.js';
import { store } from '../../js/progress.js';

export { STAGES };
export const N = STAGES.length;
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Kept in memory so flipping variants keeps your code and last result.
export const state = { i: 0, code: {}, result: {}, saved: {} };

const fromHash = STAGES.findIndex((s) => '#' + s.id === location.hash);
if (fromHash >= 0) state.i = fromHash;

store.load().then((v) => { state.saved = v || {}; document.dispatchEvent(new Event('proto:saved')); }).catch(() => {});

export const stage = () => STAGES[state.i];
export const code = () => state.code[stage().id] ?? state.saved[stage().id]?.code ?? stage().task.starter;
export const setCode = (v) => (state.code[stage().id] = v);
export const lastResult = () => state.result[stage().id];

export function setStage(i) {
  state.i = i;
  history.replaceState(null, '', location.search + '#' + STAGES[i].id);
}

export async function run(value) {
  const s = stage();
  setCode(value);
  const broken = checkRules(s.task, value);
  const r = broken ? { error: broken, logs: [] } : await runTests(s.task, value);
  state.result[s.id] = r;
  return r;
}

// The top bar every variant shares: back to the lesson, stage picker, theme.
export function bar({ dots = false } = {}) {
  const s = stage();
  const opts = STAGES.map((t, j) => `<option value="${j}" ${j === state.i ? 'selected' : ''}>Stage ${j + 1}: ${esc(t.title)}</option>`).join('');
  const strip = dots ? `<div class="pb-dots" aria-hidden="true">${STAGES.map((_, j) => `<i class="${j === state.i ? 'on' : ''} ${isDone(j) ? 'done' : ''}"></i>`).join('')}</div>` : '';
  return `<div class="pb-bar">
  <a class="pb-back" href="../../#${s.id}">← Lesson</a>
  <select class="pb-stage" aria-label="Stage">${opts}</select>
  ${strip}
  <span class="pb-grow"></span>
  <button class="pb-theme" type="button">${document.documentElement.dataset.theme === 'light' ? 'dark mode' : 'light mode'}</button>
</div>`;
}

export const isDone = (j) => !!state.saved[STAGES[j].id]?.passed;

// Wires the bar; `rerender` redraws the variant after a stage change.
export function wireBar(root, rerender) {
  root.querySelector('.pb-stage').addEventListener('change', (e) => { setStage(+e.target.value); rerender(); });
  const t = root.querySelector('.pb-theme');
  t.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next; // not saved: prototype only
    t.textContent = next === 'light' ? 'dark mode' : 'light mode';
  });
}

// Editor keys: Tab indents, Ctrl/Cmd+Enter runs.
export function wireEditor(ed, onRun) {
  ed.value = code();
  ed.addEventListener('input', () => setCode(ed.value));
  ed.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); ed.setRangeText('  ', ed.selectionStart, ed.selectionEnd, 'end'); setCode(ed.value); ed.dispatchEvent(new Event('input')); }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onRun(); }
  });
}

export const runKey = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘↵' : 'Ctrl+↵';

export function taskNote(s) {
  return `Keep the function name <code>${esc(s.task.fn)}</code>.${s.task.noLoops ? ' Loops are not allowed in this one.' : ''} <code>console.log</code> output shows with the results.`;
}

export const logsHtml = (r) => r.logs?.length ? `<pre class="logs">${esc(r.logs.join('\n'))}</pre>` : '';

export function summary(r) {
  if (r.error) return { cls: 'no', text: 'Did not run' };
  const ok = r.results.filter((x) => x.ok).length;
  return ok === r.results.length
    ? { cls: 'ok', text: `All ${ok} tests passed` }
    : { cls: 'no', text: `${ok} of ${r.results.length} tests passed` };
}

// WAI-ARIA tabs: arrows / Home / End move and activate; inactive tabs leave the Tab order.
export function wireTabs(list, onChange) {
  const tabs = [...list.querySelectorAll('[role=tab]')];
  const select = (t, focus) => {
    tabs.forEach((x) => {
      const on = x === t;
      x.setAttribute('aria-selected', on);
      x.tabIndex = on ? 0 : -1;
      document.getElementById(x.getAttribute('aria-controls')).hidden = !on;
    });
    if (focus) t.focus();
    onChange?.(t);
  };
  tabs.forEach((t) => t.addEventListener('click', () => select(t)));
  list.addEventListener('keydown', (e) => {
    const k = tabs.indexOf(document.activeElement);
    if (k < 0) return;
    const to = { ArrowRight: (k + 1) % tabs.length, ArrowLeft: (k - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    select(tabs[to], true);
  });
  return (id) => select(tabs.find((t) => t.id === id));
}

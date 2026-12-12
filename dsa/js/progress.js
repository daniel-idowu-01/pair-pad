// Where the learner's progress is kept.
//
// Every store has the same two methods:
//   load()          → Promise of { [stageId]: stageProgress }
//   save(id, data)  → Promise, saves one stage's progress
//
// Today progress lives in the browser (localStorage). To save it to pair-pad
// accounts later, write another store with the same two methods (for example
// one that calls a pair-pad API) and point `store` at it.

const KEY = 'dsa-path-v1';

function readAll() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {
    return {};
  }
}

export const localStore = {
  label: 'Saved in this browser',
  async load() {
    return readAll();
  },
  async save(id, data) {
    const all = readAll();
    all[id] = { ...data, updated: Date.now() };
    localStorage.setItem(KEY, JSON.stringify(all));
  },
};

export const store = localStore;

// A fresh, empty record for one stage.
export const blankProgress = (quizLength) => ({
  read: false,
  quiz: Array(quizLength).fill(null), // index of the option chosen, or null
  passed: false,
  code: null, // the learner's latest code, or null for the starter code
  tries: 0,
});

// Runs the learner's code against a stage's tests inside a Web Worker,
// so a mistake (or an endless loop) can't freeze the page.

const TIME_LIMIT_MS = 3000;

// Runs before the learner's code: captures console.log output.
const HEAD = `(function(){self.__logs=[];var f=function(v){try{return v===undefined?'undefined':(typeof v==='number'&&!isFinite(v))?String(v):typeof v==='string'?v:JSON.stringify(v)}catch(e){return String(v)}};console.log=function(){if(self.__logs.length<60)self.__logs.push([].map.call(arguments,f).join(' '))}})();\n`;

// Runs after the learner's code: finds their function and runs each test.
// Everything is inside a function so it can't clash with names they declare.
const tail = (fn) => `\n;(function(){var fn=(typeof ${fn}==='function')?${fn}:undefined;
var fmt=function(v){try{return v===undefined?'undefined':(typeof v==='number'&&!isFinite(v))?String(v):JSON.stringify(v)}catch(e){return String(v)}};
var eq=function(a,b){if(typeof a==='number'&&typeof b==='number')return a===b||Math.abs(a-b)<1e-6;if(Array.isArray(a)&&Array.isArray(b))return a.length===b.length&&a.every(function(x,i){return eq(x,b[i])});if(a&&b&&typeof a==='object'&&typeof b==='object'){var k=Object.keys(a);return k.length===Object.keys(b).length&&k.every(function(x){return eq(a[x],b[x])})}return a===b};
self.onmessage=function(e){if(!fn){postMessage({error:'I could not find a function named ${fn}. Keep that name.',logs:self.__logs});return}
var r=e.data.map(function(t){try{var got=fn.apply(null,structuredClone(t.args));return{l:t.l,ok:eq(got,t.want),got:fmt(got),want:fmt(t.want)}}catch(err){return{l:t.l,ok:false,got:'Error: '+err.message,want:fmt(t.want)}}});
postMessage({results:r,logs:self.__logs})}})();`;

// Rules some tasks add, checked before running (e.g. "use recursion, no loops").
export function checkRules(task, code) {
  if (task.noLoops) {
    const bare = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    if (/\b(for|while)\b|\.reduce\s*\(|\.forEach\s*\(/.test(bare)) {
      return 'This one must use recursion. Remove the loop (for, while, forEach or reduce) and let the function call itself.';
    }
  }
  return null;
}

// Resolves to one of:
//   { results: [{ l, ok, got, want }], logs }
//   { error: 'message', logs }
export function runTests(task, code) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([HEAD + code + tail(task.fn)], { type: 'text/javascript' }));
    let worker;
    try {
      worker = new Worker(url);
    } catch {
      URL.revokeObjectURL(url);
      resolve({ error: "Code can't run in this browser.", logs: [] });
      return;
    }
    const finish = (value) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = setTimeout(() => finish({
      error: 'Your code ran for more than 3 seconds, so it was stopped. Look for a loop that never ends or a recursive call with no base case.',
      logs: [],
    }), TIME_LIMIT_MS);
    worker.onerror = (e) => {
      e.preventDefault();
      finish({ error: 'Your code has an error: ' + (e.message || 'unknown error'), logs: [] });
    };
    worker.onmessage = (e) => finish({ logs: [], ...e.data });
    worker.postMessage(task.tests);
  });
}

// Stage 3: lesson, quiz and coding task.
// learn: lesson HTML. quiz: { q, o: options, a: index of the right option, why }.
// task.tests: { l: label, args: arguments for task.fn, want: expected return value }.

export default {
  id: 'recursion',
  ch:3,title:'Recursion and the call stack',stop:'Recursion',sub:'A function that calls itself, and how the computer keeps track.',
learn:`<p>Imagine a box with boxes inside, and more boxes inside those. Somewhere there's a key. One way to search: "look through the box; if you find a box, do the same thing to it." A function that calls itself like this is <b>recursive</b>.</p>
<div class="idea"><b>Key idea:</b> every recursive function has two parts. The <b>base case</b> says when to stop. The <b>recursive case</b> calls itself on a smaller problem.</div>
<pre>function countdown(i) {
  console.log(i);
  if (i &lt;= 1) return;   // base case: stop
  countdown(i - 1);     // recursive case: smaller problem
}</pre>
<p>Forget the base case and it runs forever.</p>
<h3>The call stack</h3>
<ul><li>A <b>stack</b> is like a pile of sticky notes. You can only <b>push</b> (add on top) and <b>pop</b> (take off the top).</li>
<li>When a function calls another function, the first one is <b>paused</b> and its variables are saved on the <b>call stack</b>.</li>
<li>The top of the stack is the call running right now. When it finishes, it's popped, and the one below picks up where it left off.</li>
<li>Each recursive call adds a box to the stack, so very deep recursion uses a lot of memory.</li></ul>
<pre>fact(3) = 3 * fact(2)
            2 * fact(1)
                1          ← base case, first to finish
answer: 3 * 2 * 1 = 6</pre>`,
quiz:[
{q:'The call stack shows greet2 on top of greet. What does that tell you?',o:['greet2 finished, greet is running','greet called greet2 and is paused waiting for it','Both run at the same time','greet was called by greet2'],a:1,why:'The top box is the call running now. greet is half done, waiting for greet2 to return.'},
{q:'Your recursive function has no base case and runs forever. What happens to the stack?',o:['Nothing','It shrinks to zero','It grows until it runs out of space (stack overflow)','It sorts itself'],a:2,why:'Every call adds a box. Memory runs out and the program stops with a stack overflow error.'},
{q:'What are the two parts of every recursive function?',o:['Push and pop','Base case and recursive case','Input and output','Loop and counter'],a:1,why:'The base case stops it; the recursive case moves toward the base case.'}],
task:{fn:'sum',noLoops:true,
prompt:'Write <code>sum(list)</code> that adds up all numbers in a list <b>using recursion</b>. No <code>for</code>, <code>while</code> or <code>reduce</code> allowed.',
hint:'Base case: an empty list sums to 0. Recursive case: the first item plus sum(list.slice(1)).',
starter:`function sum(list) {
  // Base case: what is the sum of an empty list?

  // Recursive case: first item + sum of the rest

}`,
solution:`function sum(list) {
  if (list.length === 0) return 0;
  return list[0] + sum(list.slice(1));
}`,
tests:[{l:'sum([1, 2, 3, 4])',args:[[1,2,3,4]],want:10},{l:'sum of empty list',args:[[]],want:0},{l:'sum([7])',args:[[7]],want:7},{l:'sum([2, 4, 6])',args:[[2,4,6]],want:12}]}};

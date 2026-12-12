// Stage 6: lesson, quiz and coding task.
// learn: lesson HTML. quiz: { q, o: options, a: index of the right option, why }.
// task.tests: { l: label, args: arguments for task.fn, want: expected return value }.

export default {
  id: 'breadth-first-search',
  ch:6,title:'Graphs and breadth-first search',stop:'BFS',sub:'Find the shortest path when every step counts the same.',
learn:`<p>A <b>graph</b> shows how things connect. It's made of <b>nodes</b> (people, places) and <b>edges</b> (the links between them). An arrow from Alex to Rama means Alex points to Rama: Rama is Alex's <b>out-neighbor</b>.</p>
<h3>Storing a graph</h3>
<p>Use a hash table: each node maps to the list of nodes it points to.</p>
<pre>const graph = {
  you:   ['alice', 'bob', 'claire'],
  bob:   ['anuj', 'peggy'],
  alice: ['peggy'],
  ...
};</pre>
<h3>Breadth-first search (BFS)</h3>
<p>BFS answers two questions: <b>is there a path</b> from A to B, and <b>what is the shortest path</b>? Picture looking for a mango seller among your friends: check all your friends first, then friends of friends, and so on.</p>
<ul><li>Keep a <b>queue</b> of people to check. A queue is first in, first out (FIFO), like a bus line. A stack is last in, first out (LIFO).</li>
<li>Take the first person off the queue. If they're the one, you're done. If not, add their neighbors to the back of the queue.</li>
<li>Keep a <b>set of people already checked</b>. Otherwise you may check someone twice, or loop forever.</li></ul>
<div class="idea"><b>Key idea:</b> because closer people join the queue first, they're checked first, so BFS finds the <b>shortest</b> path.</div>
<div class="speed"><div><b>O(V + E)</b><span>V = nodes, E = edges</span></div></div>
<p>A <b>directed</b> graph has arrows (one way). An <b>undirected</b> graph has plain lines (both ways). A <b>topological sort</b> orders tasks so each comes after the tasks it depends on.</p>`,
quiz:[
{q:'Why does BFS use a queue rather than a stack?',o:['Queues use less memory','So people are checked in the order they were added, which gives the shortest path','Stacks cannot hold names','It doesn\'t matter'],a:1,why:'First-degree friends are added first, so they must be checked first. A queue keeps that order.'},
{q:'Why keep a set of people you have already searched?',o:['To print them later','To avoid checking someone twice and to stop infinite loops','To sort them','BFS doesn\'t need it'],a:1,why:'If you and Peggy point at each other, you would bounce between you forever without it.'},
{q:'What is the run time of BFS?',o:['O(log n)','O(n²)','O(V + E)','O(1)'],a:2,why:'You visit every node (V) and follow every edge (E).'}],
task:{fn:'shortestPath',
prompt:'Write <code>shortestPath(graph, start, goal)</code>. The graph is an object mapping each node to its out-neighbors. Return the <b>number of steps</b> on the shortest path, <code>0</code> if start is the goal, and <code>-1</code> if there is no path.',
hint:'Use a queue of [node, steps] pairs. Start with [[start, 0]]. Use queue.shift() to take from the front, and a Set for searched nodes. Use graph[node] || [] in case a node has no entry.',
starter:`function shortestPath(graph, start, goal) {
  const queue = [[start, 0]];
  const searched = new Set();
  // Your code here

  return -1;
}`,
solution:`function shortestPath(graph, start, goal) {
  const queue = [[start, 0]];
  const searched = new Set();
  while (queue.length > 0) {
    const [node, steps] = queue.shift();
    if (node === goal) return steps;
    if (searched.has(node)) continue;
    searched.add(node);
    for (const next of graph[node] || []) {
      queue.push([next, steps + 1]);
    }
  }
  return -1;
}`,
tests:(()=>{const g={you:['alice','bob','claire'],bob:['anuj','peggy'],alice:['peggy'],claire:['thom','jonny'],anuj:[],peggy:[],thom:[],jonny:[]};return[{l:'you → thom',args:[g,'you','thom'],want:2},{l:'you → bob',args:[g,'you','bob'],want:1},{l:'you → you',args:[g,'you','you'],want:0},{l:'anuj → you (no path)',args:[g,'anuj','you'],want:-1},{l:'A loop: a ↔ b, look for c',args:[{a:['b'],b:['a']},'a','c'],want:-1}]})()}};

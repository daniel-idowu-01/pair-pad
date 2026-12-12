// Stage 9: lesson, quiz and coding task.
// learn: lesson HTML. quiz: { q, o: options, a: index of the right option, why }.
// task.tests: { l: label, args: arguments for task.fn, want: expected return value }.

export default {
  id: 'dijkstra',
  ch:9,title:"Dijkstra's algorithm",stop:'Dijkstra',sub:'Shortest path when some steps cost more than others.',
learn:`<p>BFS finds the path with the <b>fewest segments</b>. But if each segment takes a different time, the fewest segments may not be the <b>fastest</b>. When edges have numbers (<b>weights</b>), use <b>Dijkstra's algorithm</b>.</p>
<h3>The four steps</h3>
<ul><li><b>1.</b> Find the <b>cheapest node</b>: the one you can reach for the least cost that you haven't processed yet.</li>
<li><b>2.</b> Check its neighbors. If going through this node is cheaper, <b>update</b> their cost and set this node as their <b>parent</b>.</li>
<li><b>3.</b> Mark the node processed and repeat for every node.</li>
<li><b>4.</b> Follow the parents backward from the finish to get the path.</li></ul>
<div class="idea"><b>Key idea:</b> once a node is the cheapest one left, there's no cheaper way to reach it. That's why each node is processed only once.</div>
<p>You keep three hash tables: the <b>graph</b>, the <b>costs</b> (start with Infinity for unknown), and the <b>parents</b>.</p>
<pre>const graph = {
  start: { a: 6, b: 2 },
  a:     { fin: 1 },
  b:     { a: 3, fin: 5 },
  fin:   {}
};
// cheapest: start → b → a → fin = 6</pre>
<ul><li>Dijkstra works only when all weights are <b>zero or more</b>. With <b>negative</b> weights it can give wrong answers; use the <b>Bellman-Ford</b> algorithm instead.</li>
<li>"Shortest" can mean cheapest: Rama traded a book for a piano spending as little money as possible.</li></ul>`,
quiz:[
{q:'When should you use Dijkstra instead of BFS?',o:['When the graph has no edges','When edges have weights and you want the cheapest total','When the graph is a tree','Never'],a:1,why:'BFS counts segments. Dijkstra adds up weights.'},
{q:'Your graph has a negative-weight edge. What should you use?',o:["Dijkstra's algorithm",'Bellman-Ford','Binary search','Quicksort'],a:1,why:'A negative edge can make an already processed node cheaper, which breaks Dijkstra.'},
{q:'What is the first step of each round of Dijkstra?',o:['Pick a random node','Find the cheapest node not yet processed','Sort the edges','Visit the finish'],a:1,why:'You always work from the node you can reach for the least cost.'}],
task:{fn:'cheapest',
prompt:'Write <code>cheapest(graph, start, finish)</code>. The graph maps each node to <code>{neighbor: cost}</code>. Return the lowest total cost from start to finish, or <code>Infinity</code> if you cannot get there.',
hint:'Make costs = {[start]: 0} and a processed Set. Loop: pick the unprocessed node in costs with the lowest cost; if none, stop. For each neighbor, newCost = cost + weight; if it beats costs[neighbor] (or there is none), save it.',
starter:`function cheapest(graph, start, finish) {
  const costs = { [start]: 0 };
  const processed = new Set();

  function findLowestCostNode() {
    // Return the unprocessed node with the lowest cost, or null

  }

  // Your main loop here

  return costs[finish] ?? Infinity;
}`,
solution:`function cheapest(graph, start, finish) {
  const costs = { [start]: 0 };
  const processed = new Set();

  function findLowestCostNode() {
    let lowest = null;
    for (const node in costs) {
      if (processed.has(node)) continue;
      if (lowest === null || costs[node] < costs[lowest]) lowest = node;
    }
    return lowest;
  }

  let node = findLowestCostNode();
  while (node !== null) {
    const neighbors = graph[node] || {};
    for (const n in neighbors) {
      const newCost = costs[node] + neighbors[n];
      if (!(n in costs) || newCost < costs[n]) costs[n] = newCost;
    }
    processed.add(node);
    node = findLowestCostNode();
  }
  return costs[finish] ?? Infinity;
}`,
tests:[{l:'Book example: start to fin',args:[{start:{a:6,b:2},a:{fin:1},b:{a:3,fin:5},fin:{}},'start','fin'],want:6},{l:"Rama's trades: book to piano",args:[{book:{lp:5,poster:0},lp:{guitar:15,drums:20},poster:{guitar:30,drums:35},guitar:{piano:20},drums:{piano:10},piano:{}},'book','piano'],want:35},{l:'Start is the finish',args:[{a:{b:1},b:{}},'a','a'],want:0},{l:'No way to get there',args:[{a:{b:4},b:{},c:{}},'a','c'],want:Infinity}]}};

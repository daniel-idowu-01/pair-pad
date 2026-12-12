// Stage 11: lesson, quiz and coding task.
// learn: lesson HTML. quiz: { q, o: options, a: index of the right option, why }.
// task.tests: { l: label, args: arguments for task.fn, want: expected return value }.

export default {
  id: 'dynamic-programming',
  ch:11,title:'Dynamic programming',stop:'Dynamic prog.',sub:'Solve small subproblems first, save the answers in a grid, and build up.',
learn:`<p>Trying every set of items in the knapsack takes O(2ⁿ). <b>Dynamic programming (DP)</b> finds the exact best answer much faster by solving smaller problems first and reusing their answers.</p>
<h3>The knapsack grid</h3>
<p>Rows are items. Columns are bag sizes from 1 lb up to the real size. Each cell holds the best value you can fit using the items in that row and the rows above.</p>
<pre>            1 lb    2 lb    3 lb    4 lb
guitar     $1500   $1500   $1500   $1500
stereo     $1500   $1500   $1500   $3000
laptop     $1500   $1500   $2000   $3500  ← answer</pre>
<div class="idea"><b>The formula for every cell:</b> the bigger of (1) the cell above, or (2) this item's value + the best value for the space left over, which is the row above, at column (size − item weight).</div>
<p>At 4 lb in the laptop row: the cell above is $3,000. Or take the laptop ($2,000, 3 lb) and fill the 1 lb left over with the best 1 lb answer ($1,500). $3,500 wins.</p>
<h3>Things to know</h3>
<ul><li>DP works when the problem breaks into <b>separate subproblems that don't depend on each other</b>. It can't handle "if I take this, that one gets cheaper".</li>
<li>DP takes whole items only. For fractions (rice, lentils), greedy works: take the most valuable per pound first.</li>
<li>Every DP solution uses a <b>grid</b>. The cell values are what you're optimizing, and each cell is a subproblem.</li>
<li><b>Longest common substring</b>: compare two words letter by letter. If letters match, cell = top-left cell + 1, else 0. "hish" and "fish" share "ish" (3).</li>
<li><b>Longest common subsequence</b>: if they match, top-left + 1; else the bigger of the top and left cells. Used in <code>git diff</code> and DNA matching.</li></ul>`,
quiz:[
{q:'What goes in each cell of the knapsack grid?',o:['The weight of the item','The best value you can fit for that bag size, using items up to that row','The number of items','Always the item\'s price'],a:1,why:'Each cell is the answer to a smaller knapsack problem.'},
{q:'You can take part of a bag of rice. Can the DP grid handle that?',o:['Yes','No: use greedy, taking the most valuable per pound first'],a:1,why:'DP decides take-it-or-leave-it. Fractions are easy with greedy.'},
{q:'Longest common substring of "hish" and "fish"?',o:['1','2','3','4'],a:2,why:'"ish" appears in both, 3 letters long.'}],
task:{fn:'knapsack',
prompt:'Write <code>knapsack(items, capacity)</code>. Each item is <code>{name, weight, value}</code> with whole-number weights. Return the <b>highest total value</b> that fits. Use a DP grid, not brute force.',
hint:'grid = items.map(() => Array(capacity + 1).fill(0)). For each row i and size w: above = i > 0 ? grid[i-1][w] : 0. If the item fits, also try value + (i > 0 ? grid[i-1][w - weight] : 0). Keep the bigger one.',
starter:`function knapsack(items, capacity) {
  if (items.length === 0) return 0;
  // One row per item, one column per size from 0 to capacity
  const grid = items.map(() => Array(capacity + 1).fill(0));

  // Your code here: fill the grid row by row

  return grid[items.length - 1][capacity];
}`,
solution:`function knapsack(items, capacity) {
  if (items.length === 0) return 0;
  const grid = items.map(() => Array(capacity + 1).fill(0));
  items.forEach((item, i) => {
    for (let w = 0; w <= capacity; w++) {
      const above = i > 0 ? grid[i - 1][w] : 0;
      let take = 0;
      if (item.weight <= w) {
        take = item.value + (i > 0 ? grid[i - 1][w - item.weight] : 0);
      }
      grid[i][w] = Math.max(above, take);
    }
  });
  return grid[items.length - 1][capacity];
}`,
tests:(()=>{const g={name:'guitar',weight:1,value:1500},s={name:'stereo',weight:4,value:3000},l={name:'laptop',weight:3,value:2000};return[{l:'Guitar, stereo, laptop, 4 lb bag',args:[[g,s,l],4],want:3500},{l:'Add an iPhone (1 lb, $2,000)',args:[[g,s,l,{name:'iphone',weight:1,value:2000}],4],want:4000},{l:'Camping trip, 6 lb bag',args:[[{name:'water',weight:3,value:10},{name:'book',weight:1,value:3},{name:'food',weight:2,value:9},{name:'jacket',weight:2,value:5},{name:'camera',weight:1,value:6}],6],want:25},{l:'A bag that holds 0 lb',args:[[g,s],0],want:0},{l:'No items',args:[[],5],want:0}]})()}};

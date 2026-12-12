// Stage 4: lesson, quiz and coding task.
// learn: lesson HTML. quiz: { q, o: options, a: index of the right option, why }.
// task.tests: { l: label, args: arguments for task.fn, want: expected return value }.

export default {
  id: 'quicksort',
  ch:4,title:'Divide and conquer, and quicksort',stop:'Quicksort',sub:'Break a big problem into smaller ones until it is easy.',
learn:`<p><b>Divide and conquer (D&amp;C)</b> is a way of thinking, not one algorithm. It has two steps:</p>
<ul><li><b>1.</b> Find the simplest possible case. That's the base case.</li>
<li><b>2.</b> Shrink your problem each time until it becomes the base case.</li></ul>
<div class="idea"><b>Tip:</b> when the problem is about a list, the base case is usually an empty list or a list with one item.</div>
<h3>Quicksort</h3>
<p>A list with 0 or 1 items is already sorted. For anything bigger:</p>
<pre>1. Pick an item: the pivot
2. Split the rest into "smaller than pivot" and "bigger than pivot"
3. quicksort(smaller) + [pivot] + quicksort(bigger)</pre>
<pre>[33, 15, 10]  pivot 33
→ quicksort([15, 10]) + [33] + quicksort([])
→ [10, 15] + [33] + []  =  [10, 15, 33]</pre>
<h3>How fast is it?</h3>
<ul><li>Each level of splitting touches all n items: O(n) per level.</li>
<li>With a good pivot you split in half each time, so there are log n levels: <b>O(n log n)</b>. This is the average case.</li>
<li>With a bad pivot (say, always the first item on an already sorted list) one side is always empty: n levels, <b>O(n²)</b>. This is the worst case.</li>
<li>Picking a <b>random</b> pivot gives O(n log n) on average.</li></ul>
<div class="speed"><div><b>O(n log n)</b><span>quicksort average</span></div><div><b>O(n²)</b><span>quicksort worst case</span></div></div>`,
quiz:[
{q:'You write a recursive function on a list. What is usually the base case?',o:['A sorted list','An empty list or a list with one item','A list of 10 items','The pivot'],a:1,why:'Those lists need no work at all, so the function can return right away.'},
{q:'You always pick the first item as pivot and the list is already sorted. How fast is quicksort?',o:['O(n log n)','O(log n)','O(n²)','O(n)'],a:2,why:'One side is always empty, so the call stack is n levels tall and each level touches n items.'},
{q:'You build a multiplication table from every pair of items in a list of n numbers. What is the run time?',o:['O(n)','O(n²)','O(log n)','O(1)'],a:1,why:'For each of the n items you multiply by all n items: n × n.'}],
task:{fn:'quicksort',
prompt:'Write <code>quicksort(list)</code> that returns a new sorted list, using the three steps from the lesson.',
hint:'Use list[0] as the pivot. rest = list.slice(1). Use rest.filter(x => x <= pivot) and rest.filter(x => x > pivot).',
starter:`function quicksort(list) {
  // Base case: lists with 0 or 1 items are already sorted

  // Recursive case: pick a pivot, split, sort both sides

}`,
solution:`function quicksort(list) {
  if (list.length < 2) return list;
  const pivot = list[0];
  const rest = list.slice(1);
  const less = rest.filter(x => x <= pivot);
  const greater = rest.filter(x => x > pivot);
  return [...quicksort(less), pivot, ...quicksort(greater)];
}`,
tests:[{l:'Sort [10, 5, 2, 3]',args:[[10,5,2,3]],want:[2,3,5,10]},{l:'Sort an empty list',args:[[]],want:[]},{l:'All the same: [3, 3, 3]',args:[[3,3,3]],want:[3,3,3]},{l:'Reverse order',args:[[9,8,7,6,5,4,3,2,1]],want:[1,2,3,4,5,6,7,8,9]},{l:'With negatives',args:[[4,-2,0,-7]],want:[-7,-2,0,4]}]}};

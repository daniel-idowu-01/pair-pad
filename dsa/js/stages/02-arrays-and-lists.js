// Stage 2: lesson, quiz and coding task.
// learn: lesson HTML. quiz: { q, o: options, a: index of the right option, why }.
// task.tests: { l: label, args: arguments for task.fn, want: expected return value }.

export default {
  id: 'arrays-and-lists',
  ch:2,title:'Arrays, linked lists and selection sort',stop:'Arrays & lists',sub:'Two ways to keep many items in memory, and your first sorting algorithm.',
learn:`<p>Your computer's memory is like a giant set of drawers. Each drawer has an address. To keep a list of items, you have two choices.</p>
<h3>Arrays</h3>
<ul><li>All items sit <b>next to each other</b>, like friends sitting together at the movies.</li>
<li>Because they're side by side, you can jump straight to any item: <b>reading is fast</b>, O(1).</li>
<li>Adding in the middle means shifting everything after it. If there's no room, everything moves to a new spot. <b>Inserting is slow</b>, O(n).</li></ul>
<h3>Linked lists</h3>
<ul><li>Items can be <b>anywhere</b> in memory. Each one holds the address of the next one, like a treasure hunt.</li>
<li>To insert, just change what the previous item points to: <b>inserting is fast</b>, O(1).</li>
<li>To read item #10, you must walk through items 1 to 9 first: <b>reading is slow</b>, O(n).</li></ul>
<div class="speed"><div><b>O(1) / O(n)</b><span>array: read / insert</span></div><div><b>O(n) / O(1)</b><span>linked list: read / insert</span></div></div>
<div class="idea"><b>Key idea:</b> arrays are used more often, because many jobs need fast random reads.</div>
<h3>Selection sort</h3>
<p>To sort, find the smallest item, move it to a new list, and repeat with what's left. You check n items, n times, so it takes <b>O(n²)</b>. It's slow, but it's a stepping stone to quicksort.</p>
<pre>new list = []
repeat until the old list is empty:
  find the smallest item in the old list
  take it out and add it to the new list</pre>`,
quiz:[
{q:'A money app: every day you add expenses, and once a month you read them all. Array or linked list?',o:['Array','Linked list'],a:1,why:'Lots of inserts and you read every item in order, so a linked list does well.'},
{q:'You want to use binary search on a list of usernames. Array or linked list?',o:['Array','Linked list'],a:0,why:'Binary search jumps to the middle. Only arrays give that instant random access.'},
{q:'What is the run time of selection sort?',o:['O(n)','O(log n)','O(n log n)','O(n²)'],a:3,why:'You scan the list (n) to find the smallest, and you do that n times.'}],
task:{fn:'selectionSort',
prompt:'Write <code>selectionSort(list)</code> that returns a new list sorted from smallest to largest. Use the idea from the lesson: a helper <code>findSmallest</code> that returns the index of the smallest item.',
hint:'Copy the list first with [...list]. Then loop: find the smallest index, remove it with splice(index, 1), and push it onto the new list.',
starter:`function findSmallest(list) {
  let smallestIndex = 0;
  // Your code here: look at every item and remember the smallest

  return smallestIndex;
}

function selectionSort(list) {
  const copy = [...list];
  const sorted = [];
  // Your code here

  return sorted;
}`,
solution:`function findSmallest(list) {
  let smallestIndex = 0;
  for (let i = 1; i < list.length; i++) {
    if (list[i] < list[smallestIndex]) smallestIndex = i;
  }
  return smallestIndex;
}

function selectionSort(list) {
  const copy = [...list];
  const sorted = [];
  while (copy.length > 0) {
    const i = findSmallest(copy);
    sorted.push(copy.splice(i, 1)[0]);
  }
  return sorted;
}`,
tests:[{l:'Sort [5, 3, 6, 2, 10]',args:[[5,3,6,2,10]],want:[2,3,5,6,10]},{l:'Sort an empty list',args:[[]],want:[]},{l:'Sort one item',args:[[1]],want:[1]},{l:'Keep repeated numbers',args:[[3,3,1]],want:[1,3,3]},{l:'Sort negative numbers',args:[[0,-4,8,-1]],want:[-4,-1,0,8]}]}};

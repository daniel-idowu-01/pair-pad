// Stage 1: lesson, quiz and coding task.
// learn: lesson HTML. quiz: { q, o: options, a: index of the right option, why }.
// task.tests: { l: label, args: arguments for task.fn, want: expected return value }.

export default {
  id: 'binary-search',
  ch:1,title:'Binary search and Big O',stop:'Binary search',sub:'Find things fast by cutting the list in half each time.',
learn:`<p>Think of looking up a name in a phone book. You don't start on page 1. You open the middle, see if the name comes before or after, and throw away the half you don't need. That's <b>binary search</b>.</p>
<div class="idea"><b>Key idea:</b> binary search only works on a <b>sorted</b> list. Each guess removes half of what's left.</div>
<h3>Simple search vs binary search</h3>
<ul><li><b>Simple search</b> checks items one by one. A list of 100 can take 100 guesses.</li>
<li><b>Binary search</b> guesses the middle. A list of 100 takes at most 7 guesses. A list of 4 billion takes at most 32.</li>
<li>The number of steps for binary search is <b>log₂ n</b>: how many times you can cut n in half before 1 is left. log₂ 8 = 3 because 2×2×2 = 8.</li></ul>
<h3>Big O: how run time grows</h3>
<p>Big O doesn't measure seconds. It tells you how the number of steps grows as the list grows. It describes the <b>worst case</b>.</p>
<div class="speed"><div><b>O(log n)</b><span>log time · binary search</span></div><div><b>O(n)</b><span>linear · simple search</span></div><div><b>O(n log n)</b><span>fast sort · quicksort</span></div><div><b>O(n²)</b><span>slow sort · selection sort</span></div><div><b>O(n!)</b><span>very slow · traveling salesperson</span></div></div>
<h3>How the code thinks</h3>
<pre>low = 0, high = last index
while low &lt;= high:
  mid = middle of low and high
  if list[mid] is the item  → found it
  if list[mid] is too big   → high = mid - 1
  if list[mid] is too small → low = mid + 1
nothing left → not found</pre>`,
quiz:[
{q:'You have a sorted list of 128 names. With binary search, what is the most steps it could take?',o:['128','64','7','12'],a:2,why:'2 multiplied by itself 7 times is 128, so you can halve 128 seven times.'},
{q:'You double the list to 256 names. What is the most steps now?',o:['14','8','256','7'],a:1,why:'Doubling the list adds only one more step. That is why log time grows so slowly.'},
{q:'You have a phone number and want the person\'s name in the phone book. What is the run time?',o:['O(log n)','O(1)','O(n)','O(n²)'],a:2,why:'The book is sorted by name, not by number, so you may have to check every entry.'}],
task:{fn:'binarySearch',
prompt:'Write <code>binarySearch(list, item)</code>. The list is sorted. Return the <b>index</b> where the item is, or <code>null</code> if it isn\'t there.',
hint:'Keep two numbers, low and high. Use Math.floor((low + high) / 2) to get the middle index.',
starter:`function binarySearch(list, item) {
  let low = 0;
  let high = list.length - 1;

  // Your code here: loop while low <= high

  return null;
}`,
solution:`function binarySearch(list, item) {
  let low = 0;
  let high = list.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const guess = list[mid];
    if (guess === item) return mid;
    if (guess > item) high = mid - 1;
    else low = mid + 1;
  }
  return null;
}`,
tests:[{l:'Find 3 in [1, 3, 5, 7, 9]',args:[[1,3,5,7,9],3],want:1},{l:'Find -1 (not there)',args:[[1,3,5,7,9],-1],want:null},{l:'Find the last item, 9',args:[[1,3,5,7,9],9],want:4},{l:'Search an empty list',args:[[],5],want:null},{l:'Find the first item in a list of 8',args:[[2,4,6,8,10,12,14,16],2],want:0}]}};

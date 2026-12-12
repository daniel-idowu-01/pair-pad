// Stage 5: lesson, quiz and coding task.
// learn: lesson HTML. quiz: { q, o: options, a: index of the right option, why }.
// task.tests: { l: label, args: arguments for task.fn, want: expected return value }.

export default {
  id: 'hash-tables',
  ch:5,title:'Hash tables',stop:'Hash tables',sub:'Look things up instantly, like asking a friend who memorized every price.',
learn:`<p>A cashier searching a price book is slow. A friend who has memorized every price answers instantly. A <b>hash table</b> is that friend.</p>
<h3>How it works</h3>
<ul><li>A <b>hash function</b> turns a key (like "apple") into a number.</li>
<li>That number is an index in an array. Store the value (the price) there.</li>
<li>To look up "apple" later, run the hash function again and go straight to that slot. No searching!</li>
<li>A good hash function is <b>consistent</b> (same input, same number every time) and spreads keys out evenly.</li></ul>
<div class="idea"><b>Key idea:</b> hash tables map keys to values. In JavaScript, use an object <code>{}</code>, a <code>Map</code>, or a <code>Set</code> for keys only.</div>
<h3>What they're good for</h3>
<ul><li><b>Lookups:</b> phone book, name → number. DNS: website → IP address.</li>
<li><b>Catching duplicates:</b> has this person already voted?</li>
<li><b>Caching:</b> remember an answer instead of working it out again.</li></ul>
<h3>Collisions and load factor</h3>
<ul><li>A <b>collision</b> is when two keys land in the same slot. The slot then holds a small linked list.</li>
<li>Too many collisions make the table slow, up to O(n) in the worst case.</li>
<li><b>Load factor</b> = items ÷ slots. When it goes above 0.7, make the array twice as big.</li></ul>
<div class="speed"><div><b>O(1)</b><span>search, insert, delete on average</span></div><div><b>O(n)</b><span>worst case, with many collisions</span></div></div>`,
quiz:[
{q:'Which hash function is consistent?',o:['f(x) = a random number','f(x) = the next empty slot','f(x) = the length of the string'],a:2,why:'The same word always has the same length, so you always land in the same slot.'},
{q:'A hash table has 4 slots and 3 items. The load factor is 0.75. What should you do?',o:['Nothing','Resize it to about twice the size','Delete an item','Sort it'],a:1,why:'The rule of thumb is to resize when the load factor is above 0.7.'},
{q:'What is the average run time to look up a key in a hash table?',o:['O(1)','O(log n)','O(n)','O(n²)'],a:0,why:'The hash function sends you straight to the slot, no matter how big the table is.'}],
task:{fn:'firstRepeat',
prompt:'You run a voting booth. Write <code>firstRepeat(names)</code>: go through the names in order and return the first name that shows up <b>a second time</b>. If nobody votes twice, return <code>null</code>. Use a hash table, not a nested loop.',
hint:'Make const voted = new Set() (or {}). For each name: if voted.has(name), return it; otherwise voted.add(name).',
starter:`function firstRepeat(names) {
  const voted = new Set();
  // Your code here

  return null;
}`,
solution:`function firstRepeat(names) {
  const voted = new Set();
  for (const name of names) {
    if (voted.has(name)) return name;
    voted.add(name);
  }
  return null;
}`,
tests:[{l:'tom, mike, mike',args:[['tom','mike','mike']],want:'mike'},{l:'Nobody repeats',args:[['ann','ben','cat']],want:null},{l:'jen, bob, tom, bob, jen',args:[['jen','bob','tom','bob','jen']],want:'bob'},{l:'Empty list',args:[[]],want:null}]}};

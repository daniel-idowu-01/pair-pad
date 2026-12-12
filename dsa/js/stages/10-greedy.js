// Stage 10: lesson, quiz and coding task.
// learn: lesson HTML. quiz: { q, o: options, a: index of the right option, why }.
// task.tests: { l: label, args: arguments for task.fn, want: expected return value }.

export default {
  id: 'greedy',
  ch:10,title:'Greedy algorithms',stop:'Greedy',sub:'Pick the best-looking move at every step. Simple, fast, and often good enough.',
learn:`<p>A <b>greedy algorithm</b> makes the best choice it can <b>right now</b> at each step and hopes that adds up to the best answer overall.</p>
<h3>When greedy is perfect: class scheduling</h3>
<p>You want as many classes as possible in one room. Pick the class that <b>ends soonest</b>. Then pick the next class that starts after it ends and ends soonest. Repeat. This simple rule gives the best answer.</p>
<pre>Art 9–10, Eng 9:30–10:30, Math 10–11,
CS 10:30–11:30, Music 11–12
→ Art, Math, Music</pre>
<h3>When greedy is only close: the knapsack</h3>
<p>Your bag holds 35 lb. Stereo $3,000 (30 lb), laptop $2,000 (20 lb), guitar $1,500 (15 lb). Greedy grabs the stereo: $3,000. But laptop + guitar = $3,500. Greedy isn't always best.</p>
<h3>When greedy is your best option: NP-hard problems</h3>
<ul><li>Covering all 50 states with the fewest radio stations means checking every subset: <b>O(2ⁿ)</b>. With 100 stations that would take longer than the universe has existed.</li>
<li>No fast exact algorithm is known for problems like this. They're <b>NP-hard</b>.</li>
<li>Greedy <b>approximation</b>: keep picking the station that covers the most uncovered states. It runs in O(n²) and gets close.</li></ul>
<div class="idea"><b>Sometimes perfect is the enemy of good.</b> An approximation is judged by how fast it is and how close it gets.</div>`,
quiz:[
{q:'What does a greedy algorithm do at each step?',o:['Tries every option','Picks the locally best choice','Picks randomly','Goes back and undoes choices'],a:1,why:'It takes the best move right now and never looks back.'},
{q:'For the set-covering problem with many stations, why use greedy?',o:['It always gives the exact best answer','The exact method takes O(2ⁿ), far too slow, and greedy gets close fast','Greedy uses a hash table','It is the only algorithm that uses sets'],a:1,why:'Set covering is NP-hard. An approximation is the practical choice.'},
{q:'Bag holds 35 lb: stereo $3,000/30 lb, laptop $2,000/20 lb, guitar $1,500/15 lb. What does "take the most expensive first" give?',o:['$3,500','$3,000','$4,500','$2,000'],a:1,why:'It takes the stereo, then nothing else fits. The best answer would be $3,500.'}],
task:{fn:'pickClasses',
prompt:'Write <code>pickClasses(classes)</code>. Each class is <code>{name, start, end}</code> with times as numbers (9.5 means 9:30). Return the names of the classes you would hold, in time order, using the greedy rule: always take the class that ends soonest and starts after the last one ended.',
hint:'Sort a copy by end time: [...classes].sort((a, b) => a.end - b.end). Keep lastEnd = -Infinity. Take a class when its start >= lastEnd.',
starter:`function pickClasses(classes) {
  const chosen = [];
  // Your code here

  return chosen;
}`,
solution:`function pickClasses(classes) {
  const sorted = [...classes].sort((a, b) => a.end - b.end);
  const chosen = [];
  let lastEnd = -Infinity;
  for (const c of sorted) {
    if (c.start >= lastEnd) {
      chosen.push(c.name);
      lastEnd = c.end;
    }
  }
  return chosen;
}`,
tests:(()=>{const c=[{name:'art',start:9,end:10},{name:'eng',start:9.5,end:10.5},{name:'math',start:10,end:11},{name:'cs',start:10.5,end:11.5},{name:'music',start:11,end:12}];return[{l:'The book schedule',args:[c],want:['art','math','music']},{l:'Same classes, shuffled',args:[[c[4],c[1],c[3],c[0],c[2]]],want:['art','math','music']},{l:'No classes',args:[[]],want:[]},{l:'One long class vs two short ones',args:[[{name:'long',start:8,end:12},{name:'a',start:8,end:9},{name:'b',start:9,end:10}]],want:['a','b']}]})()}};

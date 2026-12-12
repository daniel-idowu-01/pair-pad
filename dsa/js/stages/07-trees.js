// Stage 7: lesson, quiz and coding task.
// learn: lesson HTML. quiz: { q, o: options, a: index of the right option, why }.
// task.tests: { l: label, args: arguments for task.fn, want: expected return value }.

export default {
  id: 'trees',
  ch:7,title:'Trees and depth-first search',stop:'Trees & DFS',sub:'Graphs with no loops, and a second way to walk them.',
learn:`<p>A <b>tree</b> is a graph with <b>no cycles</b>. You can never walk in a circle back to where you started. A folder on your computer is a tree.</p>
<ul><li>The <b>root</b> is the one node at the top with no parent.</li>
<li>Every other node has exactly <b>one parent</b>. Nodes with no children are <b>leaves</b>.</li>
<li>A <b>binary tree</b> lets each node have at most two children: a left child and a right child.</li></ul>
<div class="idea"><b>Key idea:</b> trees have no cycles, so you don't need a "searched" set. You can never visit the same node twice.</div>
<h3>Depth-first search (DFS)</h3>
<ul><li><b>BFS</b> puts a folder in a queue to look at later, and finishes the current level first.</li>
<li><b>DFS</b> goes inside a folder <b>right away</b>, as deep as it can, then comes back. Recursion makes this short to write.</li>
<li>Both visit every node. But <b>only BFS finds the shortest path</b>. DFS might find a mango seller three steps away when one is just one step away.</li></ul>
<pre>pics/
  2001/ a.png, space.png
  odyssey.png
BFS prints: odyssey.png, a.png, space.png
DFS prints: a.png, space.png, odyssey.png</pre>
<h3>Huffman coding</h3>
<p>A compression trick that uses a binary tree. Letters sit only at the leaves. Go left = 0, go right = 1. Letters used often get short codes, rare letters get long ones, so the text takes fewer bits than 8 per letter.</p>`,
quiz:[
{q:'What makes a graph a tree?',o:['It has a root and no cycles','Every node has two children','It is sorted','It has weights'],a:0,why:'A tree is a connected graph with no cycles. We use rooted trees, so there is one root.'},
{q:'You need the closest mango seller in your network. Which search?',o:['DFS','BFS','Either one'],a:1,why:'DFS goes deep first and can miss a closer seller. BFS checks the closest people first.'},
{q:'In Huffman coding, which letters get the shortest codes?',o:['Letters near A','The rarest letters','The letters used most often','All codes are the same length'],a:2,why:'Giving frequent letters short codes saves the most space.'}],
task:{fn:'listFiles',
prompt:'Write <code>listFiles(folder)</code> using <b>depth-first search</b>. A folder looks like <code>{name, children: [...]}</code>. A file has a name and no <code>children</code>. Return the file names in DFS order: go into each folder as soon as you see it.',
hint:'Loop over folder.children. If an item has children, add the results of listFiles(item). Otherwise push item.name.',
starter:`function listFiles(folder) {
  const names = [];
  // Your code here

  return names;
}`,
solution:`function listFiles(folder) {
  const names = [];
  for (const item of folder.children) {
    if (item.children) names.push(...listFiles(item));
    else names.push(item.name);
  }
  return names;
}`,
tests:[{l:'The pics folder from the book',args:[{name:'pics',children:[{name:'2001',children:[{name:'a.png'},{name:'space.png'}]},{name:'odyssey.png'}]}],want:['a.png','space.png','odyssey.png']},{l:'An empty folder',args:[{name:'empty',children:[]}],want:[]},{l:'Folders inside folders',args:[{name:'root',children:[{name:'x.txt'},{name:'a',children:[{name:'b',children:[{name:'deep.txt'}]},{name:'y.txt'}]},{name:'z.txt'}]}],want:['x.txt','deep.txt','y.txt','z.txt']}]}};

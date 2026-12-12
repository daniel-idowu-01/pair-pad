// Stage 8: lesson, quiz and coding task.
// learn: lesson HTML. quiz: { q, o: options, a: index of the right option, why }.
// task.tests: { l: label, args: arguments for task.fn, want: expected return value }.

export default {
  id: 'balanced-trees',
  ch:8,title:'Binary search trees and balance',stop:'Balanced trees',sub:'Fast search and fast insert in one structure, as long as the tree stays short.',
learn:`<p>A sorted array searches fast, O(log n), but inserting is slow, O(n). A linked list inserts fast but searches slow. A <b>binary search tree (BST)</b> gets the best of both.</p>
<div class="idea"><b>BST rule:</b> everything in the <b>left</b> subtree is smaller than the node. Everything in the <b>right</b> subtree is bigger.</div>
<pre>        10
       /  \\
      5    20
     / \\     \\
    2   7    25</pre>
<p>To find 7: start at 10. 7 is smaller, go left to 5. 7 is bigger, go right. Found it! Each step throws away half the tree, just like binary search.</p>
<h3>Shorter trees are faster</h3>
<ul><li>The <b>height</b> is the most steps from the root to any node. A search takes at most height steps.</li>
<li>A balanced tree has height O(log n). If you insert 10, 20, 30, 40 in order, every node goes right and the tree becomes a line: height O(n), as slow as a linked list.</li>
<li><b>AVL trees</b> fix this by themselves. Each node stores a <b>balance factor</b> (−1, 0 or 1). If it reaches −2 or 2, the tree <b>rotates</b> nodes to get short again.</li>
<li><b>Splay trees</b> move what you just looked up to the root, so repeat lookups are fast.</li>
<li><b>B-trees</b> put many keys in each node. Databases use them because reading a big chunk at once means less <b>seek time</b>.</li></ul>
<div class="speed"><div><b>O(log n)</b><span>balanced BST: search and insert</span></div><div><b>O(n)</b><span>unbalanced tree in a line</span></div></div>`,
quiz:[
{q:'In a BST, where are the values smaller than a node?',o:['In its right subtree','In its left subtree','Above it','Anywhere'],a:1,why:'Left is smaller, right is bigger. That rule lets you skip half the tree at each step.'},
{q:'You insert 10, 20, 30, 40, 50 into a plain BST in that order. What does it look like?',o:['Perfectly balanced','A straight line going right, height O(n)','A B-tree','A hash table'],a:1,why:'Each new number is bigger than all the others, so it always goes right.'},
{q:'When does an AVL tree rotate?',o:['After every insert','When a balance factor reaches −2 or 2','Never','When the tree has 100 nodes'],a:1,why:'A difference of 1 is allowed. A difference of 2 means it is out of balance.'}],
task:{fn:'contains',
prompt:'Write <code>contains(node, target)</code> for a BST. Each node is <code>{value, left, right}</code>, and an empty child is <code>null</code>. Return <code>true</code> if the target is in the tree. Use the BST rule: only go down <b>one</b> side at each step.',
hint:'Base case: if node is null, return false. If target equals node.value, return true. If target is smaller, search node.left, else node.right.',
starter:`function contains(node, target) {
  // Your code here

}`,
solution:`function contains(node, target) {
  if (node === null) return false;
  if (target === node.value) return true;
  if (target < node.value) return contains(node.left, target);
  return contains(node.right, target);
}`,
tests:(()=>{const n=(value,left=null,right=null)=>({value,left,right});const t=n(10,n(5,n(2),n(7)),n(20,null,n(25)));return[{l:'Find 7',args:[t,7],want:true},{l:'Look for 8 (not there)',args:[t,8],want:false},{l:'Find 25',args:[t,25],want:true},{l:'Find the root, 10',args:[t,10],want:true},{l:'Empty tree',args:[null,1],want:false}]})()}};

// Stage 12: lesson, quiz and coding task.
// learn: lesson HTML. quiz: { q, o: options, a: index of the right option, why }.
// task.tests: { l: label, args: arguments for task.fn, want: expected return value }.

export default {
  id: 'knn',
  ch:12,title:'K-nearest neighbors',stop:'KNN',sub:'Classify or predict by looking at the most similar examples.',
learn:`<p>Is this fruit an orange or a grapefruit? Look at the 3 fruits most like it. If most are oranges, it's probably an orange. That's <b>k-nearest neighbors (KNN)</b>.</p>
<h3>Features and distance</h3>
<ul><li>Turn each thing into numbers, called <b>features</b>. A fruit might be [size, redness]. A movie fan might be their ratings for [comedy, action, drama, horror, romance]. This is <b>feature extraction</b>.</li>
<li>A list of numbers like this is called a <b>vector</b>.</li>
<li>Measure how close two things are with the distance formula: square each difference, add them up, take the square root.</li></ul>
<pre>Priyanka (3,4,4,1,4)  Justin (4,3,5,1,5)
√(1+1+1+0+1) = √4 = 2   → very similar taste</pre>
<h3>Two jobs KNN does</h3>
<ul><li><b>Classification</b>: put something in a group (orange or grapefruit, spam or not).</li>
<li><b>Regression</b>: predict a number. Average the neighbors' values. Five similar users rated a movie 5, 4, 4, 5, 3, so predict 4.2.</li></ul>
<div class="idea"><b>Picking good features matters most.</b> Features should relate to what you're predicting and not be biased.</div>
<h3>Beyond KNN</h3>
<ul><li>If users rate on different scales, <b>normalize</b> their ratings first, or use <b>cosine similarity</b>.</li>
<li>For millions of users, a common rule is to look at about √N neighbors, not just 5.</li>
<li>Training a model: gather data, clean it, extract features, train on 90%, check on the other 10%, then tune settings like k.</li></ul>`,
quiz:[
{q:'Predicting how many loaves of bread to bake tomorrow is…',o:['Classification','Regression'],a:1,why:'You are predicting a number, not picking a group.'},
{q:'Yogi rates anything he likes a 5; Pinky saves 5s for the very best. Same taste. How do you compare them fairly?',o:['Ignore Pinky','Normalize: scale each person\'s ratings by their average','Use a bigger k','Use binary search'],a:1,why:'Normalizing puts both on the same scale before measuring distance.'},
{q:'Netflix has millions of users. Is looking at 5 nearest neighbors enough?',o:['Too high','About right','Too low'],a:2,why:'Few neighbors makes results easy to skew. A rule of thumb is √N neighbors.'}],
task:{fn:'predict',
prompt:'You run a bakery. Write <code>predict(days, today, k)</code>. Each past day is <code>{features: [weather, weekend, game], loaves}</code>. Find the <b>k</b> days closest to <code>today</code> using the distance formula, and return the <b>average</b> loaves sold on those days.',
hint:'Write distance(a, b) with Math.sqrt and a loop over the features. Map each day to {d, loaves}, sort by d, take slice(0, k), then average the loaves.',
starter:`function distance(a, b) {
  // Your code here: √( (a0-b0)² + (a1-b1)² + ... )

}

function predict(days, today, k) {
  // Your code here

}`,
solution:`function distance(a, b) {
  let total = 0;
  for (let i = 0; i < a.length; i++) total += (a[i] - b[i]) ** 2;
  return Math.sqrt(total);
}

function predict(days, today, k) {
  const nearest = days
    .map(day => ({ d: distance(day.features, today), loaves: day.loaves }))
    .sort((x, y) => x.d - y.d)
    .slice(0, k);
  const total = nearest.reduce((s, n) => s + n.loaves, 0);
  return total / nearest.length;
}`,
tests:(()=>{const d=[{features:[5,1,0],loaves:300},{features:[3,1,1],loaves:225},{features:[1,1,0],loaves:75},{features:[4,0,1],loaves:200},{features:[4,0,0],loaves:150},{features:[2,0,0],loaves:50}];return[{l:'Good weather weekend, k = 4',args:[d,[4,1,0],4],want:218.75},{l:'Same day, k = 2',args:[d,[4,1,0],2],want:225},{l:'k = 6 uses every day',args:[d,[4,1,0],6],want:1000/6}]})()}};

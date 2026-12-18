# DSA practice path

A hands-on course for data structures and algorithms, following *Grokking Algorithms* (2nd edition). Each of its 12 stages has a short lesson, a quiz and a JavaScript coding task whose tests run in the browser.

It is a plain static site: no build step, no dependencies, and no connection to the Next.js app around it. It is served at **dsa.pair-pad.xyz**.

## Layout

```
dsa/
  index.html            page shell
  css/style.css         all styles
  js/main.js            page logic: rendering, navigation, events
  js/runner.js          runs learner code against tests in a Web Worker (3 s limit)
  js/progress.js        where progress is saved (browser localStorage today)
  js/stages/index.js    the stages, in order
  js/stages/NN-*.js     one file per stage: lesson, quiz, coding task
```

Each stage has its own address, for example `https://dsa.pair-pad.xyz/#binary-search` for the lesson and quiz, and `https://dsa.pair-pad.xyz/#binary-search/build` for Build mode (task on the left, editor and test results on the right).

## Run it locally

The scripts are ES modules, so open the folder through a local web server, not by double-clicking `index.html`:

```
npx serve dsa
```

## Add or change a stage

1. Copy a file in `js/stages/` and edit it. Give it a new, unique `id`. The id is used in the address and as the key for saved progress, so don't rename the id of a stage people have already started.
2. Import it in `js/stages/index.js` and add it to the list.
3. In `task`, `fn` is the function name the learner writes. Each test is `{ l: label, args: [...], want: expectedResult }`. Run the solution against its tests before publishing.

## Save progress to pair-pad accounts later

Progress is saved in the learner's browser today. `js/progress.js` explains the two methods a store needs (`load` and `save`). To save to pair-pad accounts, write a store that calls a pair-pad API and point `store` at it. No other file needs to change.

## Deploy

The server already runs pair-pad from `/opt/pair-pad` behind Caddy, and `deploy/Caddyfile` has a `dsa.pair-pad.xyz` block that serves this folder.

1. At your DNS provider, add an **A record** for `dsa` pointing at the same server IP as `pair-pad.xyz`.
2. Merge to the deploy branch and run `deploy/redeploy.sh` on the server. It pulls the code and reloads Caddy, and Caddy gets the HTTPS certificate for the new name by itself.

Updates to the course are just `git pull`. `--skip-build` is enough when only `dsa/` changed.

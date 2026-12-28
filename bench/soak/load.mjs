// Keeps many live tabs open on a built starter app while notes are added and removed, and prints
// the server's memory. How to run it and what to look for: README.md.
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';

const { values } = parseArgs({
  options: {
    minutes: { type: 'string', default: '5' },
    tabs: { type: 'string', default: '200' },
    port: { type: 'string', default: '4500' },
    // Kills the server every so many minutes and starts it again.
    'kill-every': { type: 'string', default: '0' },
  },
});
const minutes = Number(values.minutes);
const tabs = Number(values.tabs);
const killEvery = Number(values['kill-every']) * 60_000;
const functions = `http://127.0.0.1:${values.port}/_fn/notes/`;

let done = false;
let restarting = false;
let server;

/** Starts `dist/server.js` of the current folder. Asked, it cleans its memory up and reports it. */
async function start() {
  const report = 'data:text/javascript,process.on("message",()=>{gc();process.send(process.memoryUsage())})';
  server = spawn(process.execPath, ['--expose-gc', '--import', report, 'dist/server.js'], {
    env: { ...process.env, PORT: values.port },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  server.on('exit', (code) => {
    if (done || restarting) return;
    console.error(`The server stopped by itself (${code}).`);
    process.exit(1);
  });
  for (let tries = 0; tries < 100; tries++) {
    const answer = await fetch(`${functions}getNotes`).catch(() => undefined);
    await answer?.arrayBuffer();
    if (answer?.ok) return;
    await wait(100);
  }
  throw new Error('The server did not start. Run this in the folder of a built starter app.');
}

function memory() {
  return new Promise((resolve) => {
    server.once('message', resolve);
    server.send('memory');
  });
}

const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;

let open = 0;
let failed = 0;
let missed = 0;
let slowest = 0;
let current = { text: '', seen: new Set() };

/** One tab: a live read that closes after half a minute to two minutes, and comes back. */
async function tab(id) {
  while (!done) {
    const closes = AbortSignal.timeout(30_000 + Math.floor(Math.random() * 90_000));
    let counted = false;
    try {
      const answer = await fetch(`${functions}getNotes`, { headers: { 'x-aw-stream': 'live' }, signal: closes });
      if (!answer.ok) throw new Error(String(answer.status));
      open++;
      counted = true;
      for await (const chunk of answer.body.pipeThrough(new TextDecoderStream())) {
        if (current.text !== '' && chunk.includes(current.text)) current.seen.add(id);
      }
    } catch {
      if (!closes.aborted && !done) {
        if (!restarting) failed++;
        await wait(500);
      }
    }
    if (counted) open--;
  }
}

async function change(method, name, input) {
  const answer = await fetch(functions + name, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!answer.ok) failed++;
  return answer.json();
}

/** Kills the server without warning, starts it, and waits for the tabs to come back. */
async function restart() {
  restarting = true;
  const killed = Date.now();
  const gone = new Promise((resolve) => { server.once('exit', resolve); });
  server.kill('SIGKILL');
  await gone;
  await start();
  while (open < tabs * 0.98 && Date.now() - killed < 30_000) await wait(20);
  console.log(`killed and started again: ${open} of ${tabs} tabs back ${Date.now() - killed} ms after the kill`);
  restarting = false;
}

await start();
console.log(`before any tab: heap ${mb((await memory()).heapUsed)}`);
for (let id = 0; id < tabs; id++) {
  void tab(id);
  if (id % 50 === 0) await wait(50);
}
await wait(2000);

const end = Date.now() + minutes * 60_000;
const printEvery = Math.max(10_000, (minutes * 60_000) / 100);
let writes = 0;
let nextPrint = Date.now();
let nextKill = killEvery === 0 ? Infinity : Date.now() + killEvery;

while (Date.now() < end) {
  if (Date.now() >= nextKill) {
    await restart();
    nextKill = Date.now() + killEvery;
  }
  const text = `note-${writes++}-`;
  // A few tabs are closing or coming back at any moment, so one in twenty may miss a change.
  const expected = Math.floor(open * 0.95);
  current = { text, seen: new Set() };
  const started = Date.now();
  const note = await change('POST', 'addNote', { text });
  while (current.seen.size < expected && Date.now() - started < 5000) await wait(5);
  const took = Date.now() - started;
  if (current.seen.size < expected) missed++;
  slowest = Math.max(slowest, took);
  await change('DELETE', 'deleteNote', { id: note.id });

  if (Date.now() >= nextPrint) {
    const used = await memory();
    const time = new Date().toISOString().slice(11, 19);
    console.log(`${time}  heap ${mb(used.heapUsed)}  total ${mb(used.rss)}  tabs ${open}  changes ${writes}  slowest ${slowest} ms  missed ${missed}  failed ${failed}`);
    slowest = 0;
    nextPrint = Date.now() + printEvery;
  }
  await wait(200);
}

// The tabs close by themselves, within two minutes.
done = true;
while (open > 0) await wait(500);
await wait(5000);
console.log(`after every tab closed: heap ${mb((await memory()).heapUsed)}`);
server.kill();
process.exit(missed + failed === 0 ? 0 : 1);

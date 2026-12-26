// Sends a running starter app what an attacker would, and says which answers are wrong.
// Only for a server of your own. How to run it and what to look for: README.md.
import { connect } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';

const base = process.argv[2] ?? 'http://127.0.0.1:3000';
const { hostname, port } = new URL(base);
let wrong = 0;

function check(name, answer, allowed) {
  const right = allowed.includes(answer);
  if (!right) wrong++;
  console.log(`${right ? 'ok   ' : 'WRONG'} ${answer}  ${name}`);
}

const send = (body, headers = {}, method = 'POST', name = 'addNote') =>
  fetch(`${base}/_fn/notes/${name}`, { method, body, headers: { 'content-type': 'application/json', ...headers } })
    .then((answer) => answer.status, (error) => error.message);

/** Sends text as it is written, which `fetch` would tidy up first. */
const raw = (text) => new Promise((resolve) => {
  let answer = '';
  const socket = connect(Number(port), hostname, () => socket.write(text));
  socket.setTimeout(3000, () => socket.destroy());
  socket.on('data', (data) => { answer += data; });
  socket.on('error', () => {});
  socket.on('close', () => resolve(answer));
});
const status = (answer) => Number(answer.split(' ')[1]) || 'closed';

// Input of the wrong shape: refused, never a 500.
const deep = `${'['.repeat(5000)}${']'.repeat(5000)}`;
const inputs = ['', '{', 'null', '[]', '7', '{}', '{"text":null}', '{"text":{}}', '{"text":[1]}', '{"text":7}',
  '{"__proto__":{"admin":true}}', '{"constructor":{"prototype":{"admin":true}}}', '['.repeat(100_000), `{"text":${deep}}`];
for (const body of inputs) check(`input ${body.slice(0, 40)}`, await send(body), [400, 422]);
check('input for an id: {"$ne":null}', await send('{"id":{"$ne":null}}', {}, 'DELETE', 'deleteNote'), [400, 404, 422]);

// Another website may not change anything here.
const form = 'application/x-www-form-urlencoded';
check('a call from another website', await send('{"text":"x"}', { origin: 'https://evil.test' }), [403]);
check('a form on another website', await send('text=x', { origin: 'https://evil.test', 'content-type': form }), [403]);
check('a call from a sandboxed page', await send('{"text":"x"}', { origin: 'null' }), [403]);

// Files outside the public folder. The starter shows its page at any address, so the text is what counts.
const paths = ['/../server.js', '/..%2fserver.js', '/%2e%2e/server.js', '/assets/../../server.js', '/assets/..%5c..%5cserver.js',
  '/../../package.json', '//etc/passwd', '/../../../../../../etc/passwd', '/.env', '/%00', '/%ff'];
for (const path of paths) {
  const answer = await raw(`GET ${path} HTTP/1.1\r\nhost: app.test\r\nconnection: close\r\n\r\n`);
  const leaked = /root:.*:0:0|"dependencies"|from\s*["'](?:node:|@auwla)/.test(answer);
  check(`file ${path}`, leaked ? 'the file' : status(answer) === 500 ? 500 : 'no file', ['no file']);
}

// Too much of everything.
check('a body of 20 MB', await send(JSON.stringify({ text: 'x'.repeat(20e6) })), [413]);
check('a header of 100 KB', status(await raw(`GET / HTTP/1.1\r\nhost: app.test\r\nx-a: ${'a'.repeat(100_000)}\r\n\r\n`)), [431, 'closed']);
check('a body with two lengths', status(await raw('POST / HTTP/1.1\r\nhost: app.test\r\ncontent-length: 5\r\ntransfer-encoding: chunked\r\n\r\n0\r\n\r\n')), [400, 'closed']);

// Connections that never finish their request must not keep others waiting.
const stuck = Array.from({ length: 2000 }, () => connect(Number(port), hostname).on('error', () => {}));
for (const socket of stuck) socket.write('GET / HTTP/1.1\r\nhost: app.test\r\nx-a:');
await wait(1000);
check('the page, beside 2,000 stuck connections',
  await fetch(base, { signal: AbortSignal.timeout(5000) }).then((answer) => answer.status, () => 'no answer'), [200]);
for (const socket of stuck) socket.destroy();

// HTML in what a user wrote stays text.
await send(JSON.stringify({ text: '<img src=x onerror=alert(1)></script><script>alert(1)</script>' }));
const page = await (await fetch(base)).text();
check('HTML in a note', /<img src=x|<\/script><script>alert/.test(page) ? 'runs' : 'text', ['text']);

console.log(wrong === 0 ? '\nNothing wrong found.' : `\n${wrong} to look at.`);
process.exit(wrong === 0 ? 0 : 1);

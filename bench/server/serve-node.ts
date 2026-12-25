/** Node with no framework, on the port in `PORT`: what the Node host is measured against. */
import { createServer, type ServerResponse } from 'node:http';
import { NoteInput, noteOf, PAYLOAD, storedUser, TEXT, userOf } from './work';

function send(response: ServerResponse, value: unknown, status = 200): void {
  const body = JSON.stringify(value);
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
  response.end(body);
}

createServer((request, response) => {
  const path = request.url ?? '/';
  if (request.method === 'POST' && path === '/notes') {
    let body = '';
    request.on('data', (chunk: Buffer) => { body += chunk.toString(); });
    request.on('end', () => {
      const input = NoteInput.safeParse(JSON.parse(body));
      if (input.success) send(response, noteOf(input.data.text));
      else send(response, { message: 'Invalid note' }, 400);
    });
  } else if (path === '/text') {
    response.writeHead(200, { 'content-type': 'text/plain', 'content-length': TEXT.length });
    response.end(TEXT);
  } else if (path === '/json') {
    send(response, PAYLOAD);
  } else if (path.startsWith('/users/')) {
    send(response, userOf(path.slice(7)));
  } else if (path.startsWith('/stored/')) {
    void storedUser(path.slice(8)).then((user) => send(response, user));
  } else if (path === '/private') {
    const user = request.headers['x-user'];
    if (user === undefined) send(response, { message: 'Sign in' }, 401);
    else send(response, { user });
  } else {
    send(response, { message: 'Not Found' }, 404);
  }
}).listen(Number(process.env.PORT), '127.0.0.1');

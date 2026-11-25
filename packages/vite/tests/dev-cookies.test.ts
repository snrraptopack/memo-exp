import { expect, it } from 'bun:test';
import { developmentCookies } from '../src/dev-cookies';

const answer = () => {
  const headers = new Headers({ 'content-type': 'text/plain', 'x-kept': '1' });
  headers.append('set-cookie', 'session=abc; Path=/; HttpOnly; Secure; SameSite=Lax');
  headers.append('set-cookie', 'theme=dark; Path=/; SameSite=Lax');
  return new Response('body', { status: 201, headers });
};

it('leaves out Secure for a page on plain HTTP', async () => {
  const response = developmentCookies(new Request('http://192.168.1.4:5173/'), answer());
  expect(response.headers.getSetCookie()).toEqual(['session=abc; Path=/; HttpOnly; SameSite=Lax', 'theme=dark; Path=/; SameSite=Lax']);
  expect(response.status).toBe(201);
  expect(response.headers.get('x-kept')).toBe('1');
  expect(await response.text()).toBe('body');
});

it('keeps Secure on HTTPS, and a response without it as it is', () => {
  const secure = answer();
  expect(developmentCookies(new Request('https://localhost:5173/'), secure)).toBe(secure);
  const plain = new Response('body', { headers: { 'set-cookie': 'theme=dark; Path=/' } });
  expect(developmentCookies(new Request('http://localhost:5173/'), plain)).toBe(plain);
});

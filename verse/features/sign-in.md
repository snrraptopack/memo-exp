# Signing in

Your server sets a cookie, and the app sends it back with every request and live connection, as a
browser does. You change nothing.

**Give the cookie a lifetime.** Without one it is forgotten when the app closes, and phones close apps
often, so people would have to sign in again and again:

```ts
setCookie(response, 'session', id, { maxAge: 60 * 60 * 24 * 30 }); // 30 days
```

- Requests to your app's own server carry cookies by themselves. For another server, ask for it:
  `fetch(url, { credentials: 'include' })`.
- `document.cookie` works as in a browser. A cookie you set there goes to your server with the next request, such as
  the person's time zone. The session cookie is not in it when your server marks it `HttpOnly`, and it should.

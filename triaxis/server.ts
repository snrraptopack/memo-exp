import { serve } from '@auwla/server';
import { define, emptyRequestState } from './server/define';
import { protectPageResponses } from './server/http/responses';
import { receiveCryptoPayment } from './server/payments/crypto/hosted';
import { App } from './src/App.auwla';

const app = serve({
  define,
  state: emptyRequestState,
  trustProxy: process.env.TRIAXIS_TRUST_PROXY === 'true',
});

app.get('/healthz', () => Response.json({ ok: true }, {
  headers: { 'Cache-Control': 'no-store' },
}));

app.get('/readyz', async ({ services }) => {
  const ready = await services.readiness.check();

  return Response.json({ ok: ready }, {
    status: ready ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
});

app.use(protectPageResponses);
app.get('/desk/sign-in', () => new Response(null, { status: 302, headers: { location: '/sign-in' } }));
app.post('/webhooks/nowpayments', ({ request, services }) => {
  return receiveCryptoPayment(request, services.desk, services.cryptoCheckout);
});
app.ssr(App);

export default app;

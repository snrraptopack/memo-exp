# Server tracing

`onTrace` is told about everything the server does for a request: the request
itself, each server function call, each page render and each read of a live value.
Each event says what it was, how long it took and how it ended, so one function
feeds your logs, your metrics or OpenTelemetry:

```ts
const app = serve({
  define,
  onTrace(event) {
    console.log(`${event.requestId} ${event.kind} ${event.name} ${event.outcome} ${event.durationMs.toFixed(1)} ms`);
  },
});
```

| Field | Contents |
| --- | --- |
| `kind` | `'request'`, `'function'`, `'render'` or `'live'` |
| `name` | `GET /path` for a request, the function's name for a call or a live read, the path for a render |
| `requestId` | The request's id, the same for every event of one request |
| `startTime` | When it started, in milliseconds, like `Date.now()` |
| `durationMs` | How long it took. A request or a call counts until its answer starts; a streamed page or a live read goes on after |
| `outcome` | `'ok'` or `'error'`; a render can also end `'redirect'`, `'timeout'` or `'aborted'` |
| `status` | The answer's status, for a request or a call |
| `error` | What was thrown, when something failed |

The request id is the `x-request-id` header your load balancer or proxy sent, so
your logs line up with theirs, or a new random one. Handlers read it as
`context.requestId`, and a page's calls to its own server functions share it.

With OpenTelemetry, each event becomes a span:

```ts
import { SpanStatusCode, trace } from '@opentelemetry/api';

const tracer = trace.getTracer('my-app');

const app = serve({
  define,
  onTrace(event) {
    const span = tracer.startSpan(event.name, {
      startTime: event.startTime,
      attributes: { 'auwla.kind': event.kind, 'auwla.request_id': event.requestId },
    });
    if (event.status !== undefined) span.setAttribute('http.response.status_code', event.status);
    if (event.outcome === 'error') span.setStatus({ code: SpanStatusCode.ERROR });
    span.end(event.startTime + event.durationMs);
  },
});
```

Without `onTrace`, nothing is timed.

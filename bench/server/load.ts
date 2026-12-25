/**
 * The load: keep-alive connections, each sending its next request when the last answer has fully
 * arrived. Raw sockets rather than `fetch`, which costs more than most of the servers measured.
 *
 *     bun load.ts '{"port":3000,"connections":64,"seconds":3,"request":{…}}'
 *
 * Prints one line of JSON. One process, so it uses one core: give the server another.
 */
export interface LoadRequest {
  readonly method: string;
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface LoadResult {
  readonly requestsPerSecond: number;
  readonly p50: number;
  readonly p99: number;
  readonly failures: number;
  /** How busy the load itself was: near 1, the load and not the server is what was measured. */
  readonly loadBusy: number;
}

/** The request as sent: the headers a browser's `fetch` sends that a server looks at. */
export function requestBytes(request: LoadRequest, port: number): Uint8Array {
  const body = request.body ?? '';
  const headers: Record<string, string> = {
    host: `127.0.0.1:${port}`,
    accept: '*/*',
    'user-agent': 'auwla-bench',
    ...(request.body === undefined ? {} : { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) }),
    ...request.headers,
  };
  const lines = Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`).join('');
  return Buffer.from(`${request.method} ${request.path} HTTP/1.1\r\n${lines}\r\n${body}`);
}

const HEADERS_END = Buffer.from('\r\n\r\n');
const CHUNKS_END = Buffer.from('0\r\n\r\n');

/** The bytes the first whole answer in `received` takes, or 0 when it hasn't all arrived. */
export function answerLength(received: Buffer): number {
  const end = received.indexOf(HEADERS_END);
  if (end === -1) return 0;
  const start = end + HEADERS_END.length;
  const head = received.toString('latin1', 0, end).toLowerCase();
  const declared = /\r\ncontent-length: *(\d+)/.exec(head);
  if (declared !== null) {
    const length = start + Number(declared[1]);
    return received.length >= length ? length : 0;
  }
  if (!head.includes('\r\ntransfer-encoding: chunked')) return start;
  // The bodies here are JSON and short text, which hold no line of `0` themselves.
  const last = received.indexOf(CHUNKS_END, start);
  return last === -1 ? 0 : last + CHUNKS_END.length;
}

if (import.meta.main) {
  const { port, connections, seconds, warmup, request } = JSON.parse(process.argv[2]!) as {
    port: number; connections: number; seconds: number; warmup: number; request: LoadRequest;
  };
  const bytes = requestBytes(request, port);
  const samples = new Float64Array(8_000_000);
  let count = 0;
  let failures = 0;
  let measuring = false;
  let stopping = false;

  interface Connection { sent: number; pending: Buffer | null }
  const sockets = await Promise.all(Array.from({ length: connections }, () => Bun.connect<Connection>({
    hostname: '127.0.0.1',
    port,
    data: { sent: 0, pending: null },
    socket: {
      data(socket, chunk) {
        const { data } = socket;
        const received = data.pending === null ? chunk : Buffer.concat([data.pending, chunk]);
        if (answerLength(received) === 0) {
          data.pending = Buffer.from(received);
          return;
        }
        data.pending = null;
        const now = performance.now();
        if (measuring) {
          if (count < samples.length) samples[count] = now - data.sent;
          count++;
          // `HTTP/1.1 2xx`
          if (received[9] !== 50) failures++;
        }
        if (stopping) return;
        data.sent = now;
        socket.write(bytes);
      },
      close() { if (!stopping) failures++; },
      error() { failures++; },
    },
  })));
  for (const socket of sockets) {
    socket.data.sent = performance.now();
    socket.write(bytes);
  }
  await Bun.sleep(warmup * 1000);
  const before = process.cpuUsage();
  const started = performance.now();
  measuring = true;
  await Bun.sleep(seconds * 1000);
  measuring = false;
  const elapsed = performance.now() - started;
  const cpu = process.cpuUsage(before);
  stopping = true;
  for (const socket of sockets) socket.end();

  const sorted = samples.subarray(0, Math.min(count, samples.length)).sort();
  const at = (share: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;
  const result: LoadResult = {
    requestsPerSecond: Math.round(count / (elapsed / 1000)),
    p50: at(0.5),
    p99: at(0.99),
    failures,
    loadBusy: (cpu.user + cpu.system) / 1000 / elapsed,
  };
  console.log(JSON.stringify(result));
  process.exit(0);
}

import {afterEach,describe,expect,it,spyOn} from 'bun:test';
import {createDataRuntime,runWithDataRuntime} from '../src/index';
import {createStreamingSource} from '../src/streaming';
import {disposeFetchResource,resourceController} from '../src/resource';
import {protectLiveSources} from '../src/source-protection';
import type {FetchOptions,FetchResource,ResolvedValue,StandardSchemaV1} from '../src/types';
import {presentSourceValue, waitingSourceInputs} from '../src/source-readiness';
import {createServerFunctionRoutes,createServerRouter} from '../../server/src/http-router';
import {liveHub} from '../../server/src/live';
import {error} from '../../server/src/error';
import {waitFor} from '../../../test-support/helpers';

const runtimes:ReturnType<typeof createDataRuntime>[]=[];
afterEach(async()=>{for(const runtime of runtimes.splice(0))runtime.clear();await Promise.resolve();await Promise.resolve();});
function fixture(){
  const services={},hub=liveHub(services),calls=new Map<string,number>(),requests:Request[]=[];
  let count=0;
  const router=createServerRouter({services,routes:createServerFunctionRoutes([{
    id:'value',path:'/_fn/value',method:'GET',parameters:[{name:'id',optional:false,queryKind:'string'}],live:(_ctx,id)=>['value',String(id)],
    handler({request},id){calls.set(String(id),(calls.get(String(id))??0)+1);return {id,count,user:request.headers.get('x-user'),padding:'stable'.repeat(100)};},
  }])});
  const fetch=async(input:RequestInfo|URL,init?:RequestInit)=>{const request=new Request(input,init);requests.push(request);return router.fetch(request);};
  const runtime=createDataRuntime({baseURL:'https://app.test',fetch});runtimes.push(runtime);
  const source=(id:string,options:FetchOptions={})=>runWithDataRuntime(runtime,()=>createStreamingSource<{id:string;count:number;user:string|null}>('/_fn/value',{...options,query:{id}},'live')) as unknown as FetchResource<{id:string;count:number;user:string|null}>;
  return {runtime,hub,calls,requests,source,update(){count++;hub.invalidate(['value']);}};
}
describe('transparent live multiplexing',()=>{
  it('batches initial queries and dynamic controls while retaining sibling baselines and shared ownership',async()=>{
    const {runtime,source,requests,calls,hub,update}=fixture();
    const one=source('one'),two=source('two');await runtime.settle();
    expect(requests).toHaveLength(1);expect(one.data?.id).toBe('one');expect(two.data?.id).toBe('two');
    const three=source('three');await runtime.settle();expect(three.data?.id).toBe('three');
    expect(resourceController(three).snapshot.streaming).toBe(true);
    expect(requests).toHaveLength(2);expect(calls.get('one')).toBe(1);expect(calls.get('two')).toBe(1);
    const shared=source('one');disposeFetchResource(one);await Promise.resolve();expect(requests).toHaveLength(2);
    disposeFetchResource(three);await waitFor(()=>expect(requests).toHaveLength(3));
    update();await waitFor(()=>expect(two.data?.count).toBe(1));expect(shared.data?.count).toBe(1);
    expect(requests.filter(request=>request.headers.get('x-aw-multiplex')==='1')).toHaveLength(3);
    disposeFetchResource(shared);disposeFetchResource(two);
    await waitFor(()=>expect(Reflect.get(hub,'listeners').size).toBe(0));
  });

  it('does not let asynchronous validation block other subscriptions',async()=>{
    const {runtime,source}=fixture();const gate=Promise.withResolvers<void>();
    const schema:StandardSchemaV1={ '~standard':{version:1,vendor:'test',async validate(value){await gate.promise;return {value};}}};
    const slow=source('slow',{validate:schema} as FetchOptions),fast=source('fast');
    try{await waitFor(()=>expect(fast.data?.id).toBe('fast'));expect(slow.data).toBeUndefined();}
    finally{gate.resolve();await runtime.settle();}
    expect(slow.data?.id).toBe('slow');
  });

  it('preserves independent optimistic holds and private patch baselines on the shared connection',async()=>{
    const {runtime,source,update}=fixture(),one=source('one'),two=source('two');await runtime.settle();
    const release=protectLiveSources(one);one.data!.count=100;
    update();await waitFor(()=>expect(two.data?.count).toBe(1));expect(one.data?.count).toBe(100);
    await waitFor(()=>expect(resourceController(one).entry!.protection.stamp?.revision).toBe(1));
    release();expect(one.data?.count).toBe(1);
    one.data!.count=200;update();await waitFor(()=>expect(one.data?.count).toBe(2));
  });

  it('keeps different request headers and runtime lifetimes on separate connections',async()=>{
    const {runtime,source,requests}=fixture();
    const ada=source('one',{headers:{'x-user':'Ada'}}),grace=source('one',{headers:{'x-user':'Grace'}});
    await runtime.settle();expect(requests).toHaveLength(2);expect(ada.data?.user).toBe('Ada');expect(grace.data?.user).toBe('Grace');
  });

  // Apps commonly add security headers by rebuilding every response. The live read must still
  // reach the browser, with no knowledge of how a live subscription is handed over.
  it('delivers live reads through middleware that rebuilds every response with added headers',async()=>{
    const services={},hub=liveHub(services);let count=0;
    const router=createServerRouter({services,
      middleware:[async(_context,next)=>{
        const response=await next();const headers=new Headers(response.headers);
        headers.set('x-frame-options','DENY');headers.set('cache-control','private, no-store');
        return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
      }],
      routes:createServerFunctionRoutes([{
        id:'value',path:'/_fn/value',method:'GET',parameters:[],live:()=>['value'],handler:()=>({count}),
      }])});
    const requests:Request[]=[];
    const runtime=createDataRuntime({baseURL:'https://app.test',fetch:async(input,init)=>{const request=new Request(input,init);requests.push(request);return router.fetch(request);}});runtimes.push(runtime);
    const value=runWithDataRuntime(runtime,()=>createStreamingSource<{count:number}>('/_fn/value',{},'live')) as unknown as FetchResource<{count:number}>;
    await runtime.settle();
    expect(resourceController(value).snapshot.error).toBeNull();expect(value.data?.count).toBe(0);
    // It stays on the shared stream: a connection per live read runs out of the browser's per-site limit.
    expect(requests.every(request=>request.headers.get('x-aw-multiplex')==='1')).toBe(true);
    count=1;hub.invalidate(['value']);await waitFor(()=>expect(value.data?.count).toBe(1));
    disposeFetchResource(value);await waitFor(()=>expect(Reflect.get(hub,'listeners').size).toBe(0));
  });

  // A reader must tell "the service is unavailable" from "not found", whichever way it reads.
  it('gives a live read the status and message of the error() it returned, on every transport',async()=>{
    const services={};
    const router=createServerRouter({services,routes:createServerFunctionRoutes([{
      id:'tracking',path:'/_fn/tracking',method:'GET',parameters:[],live:()=>['tracking'],
      handler:async()=>error({message:'Tracking temporarily unavailable',retry:true},{status:503}),
    }])});
    const plain=await router.fetch(new Request('https://app.test/_fn/tracking'));
    expect(plain.status).toBe(503);
    for(const shared of [true,false]){
      const runtime=createDataRuntime({baseURL:'https://app.test',fetch:async(input,init)=>{
        if(!shared&&String(input).endsWith('/_aw/live'))return new Response(null,{status:404});
        return router.fetch(new Request(input,init));
      }});runtimes.push(runtime);
      const tracking=runWithDataRuntime(runtime,()=>createStreamingSource('/_fn/tracking',{},'live')) as unknown as FetchResource<unknown>;
      await waitFor(()=>expect(resourceController(tracking).snapshot.error).not.toBeNull());
      expect(resourceController(tracking).snapshot.error).toMatchObject({
        message:'Tracking temporarily unavailable',status:503,data:{message:'Tracking temporarily unavailable',retry:true},
      });
    }
  });

  // A function that throws once, while its database restarts, must not end the read for good.
  it('keeps a read whose function failed, shows the error, and reads again until it works, on every transport', async () => {
    for (const shared of [true, false]) {
      let failing = false, count = 0, calls = 0;
      const services = {}, hub = liveHub(services);
      const router = createServerRouter({ services, onError: () => new Response('failed', { status: 500 }), routes: createServerFunctionRoutes([{
        id: 'orders', path: '/_fn/orders', method: 'GET', parameters: [], live: () => ['orders'],
        handler: async () => {
          calls++;
          if (failing) throw new Error('database restarting');
          return { count };
        },
      }]) });
      const runtime = createDataRuntime({ baseURL: 'https://app.test', fetch: async (input, init) => {
        if (!shared && String(input).endsWith('/_aw/live')) return new Response(null, { status: 404 });
        return router.fetch(new Request(input, init));
      } }); runtimes.push(runtime);
      const orders = runWithDataRuntime(runtime, () => createStreamingSource<{ count: number }>('/_fn/orders', {}, 'live')) as unknown as FetchResource<{ count: number }>;
      await waitFor(() => expect(orders.data?.count).toBe(0));

      failing = true;
      hub.invalidate(['orders']);
      await waitFor(() => expect(resourceController(orders).snapshot.error?.message).toBe('Live query failed'));
      expect(orders.data?.count).toBe(0);
      expect(resourceController(orders).snapshot.status).toBe('success');
      // A page can still read it: the last value shows, rather than the error being thrown at a
      // binding with no error policy.
      expect(waitingSourceInputs([orders as unknown as ResolvedValue<unknown>])).toBeUndefined();
      const failedCalls = calls;

      failing = false;
      count = 1;
      await waitFor(() => expect(orders.data?.count).toBe(1), 5_000);
      expect(calls).toBeGreaterThan(failedCalls);
      expect(resourceController(orders).snapshot.error).toBeNull();
      // And it follows changes again.
      count = 2;
      hub.invalidate(['orders']);
      await waitFor(() => expect(orders.data?.count).toBe(2));
      disposeFetchResource(orders);
    }
  }, 20_000);

  it('gives a failed read the reference of the server log line, and in development says why in the console', async () => {
    const logged: string[] = [];
    const log = spyOn(console, 'error').mockImplementation((...parts: unknown[]) => { logged.push(parts.map(String).join(' ')); });
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      const router = createServerRouter({ services: {}, routes: createServerFunctionRoutes([{
        id: 'orders', path: '/_fn/orders/list', method: 'GET', parameters: [], live: () => ['orders'],
        handler: async () => { throw new Error('orders table is missing'); },
      }]) });
      const runtime = createDataRuntime({ baseURL: 'https://app.test', fetch: async (input, init) => router.fetch(new Request(input, init)) }); runtimes.push(runtime);
      const orders = runWithDataRuntime(runtime, () => createStreamingSource('/_fn/orders/list', {}, 'live')) as unknown as FetchResource<unknown>;
      await waitFor(() => expect(resourceController(orders).snapshot.error).not.toBeNull());
      const reference = resourceController(orders).snapshot.error!.reference;
      expect(reference).toMatch(/^[0-9a-f]{8}$/);
      await waitFor(() => expect(logged.some(line => line.includes('live read /_fn/orders/list failed on the server: orders table is missing')
        && line.includes(`reference ${reference}`))).toBe(true));
      // The server's own line has it too.
      expect(logged.some(line => line.includes(`failed (reference ${reference})`) || line.includes(`(reference ${reference})`))).toBe(true);
      disposeFetchResource(orders);
    } finally {
      process.env.NODE_ENV = previous;
      log.mockRestore();
    }
  });

  it('stops asking for a failed read once nobody reads it', async () => {
    let calls = 0;
    const requests: string[] = [];
    const router = createServerRouter({ services: {}, onError: () => new Response('failed', { status: 500 }), routes: createServerFunctionRoutes([{
      id: 'orders', path: '/_fn/orders', method: 'GET', parameters: [], live: () => ['orders'],
      handler: async () => { calls++; throw new Error('down'); },
    }]) });
    const runtime = createDataRuntime({ baseURL: 'https://app.test', fetch: async (input, init) => {
      requests.push(String(input));
      return router.fetch(new Request(input, init));
    } }); runtimes.push(runtime);
    const orders = runWithDataRuntime(runtime, () => createStreamingSource('/_fn/orders', {}, 'live')) as unknown as FetchResource<unknown>;
    await waitFor(() => expect(resourceController(orders).snapshot.error).not.toBeNull());
    expect(resourceController(orders).snapshot.status).toBe('error');
    disposeFetchResource(orders);
    const asked = calls, sent = requests.length;
    await Bun.sleep(1_500);
    expect(calls).toBe(asked);
    expect(requests.length).toBeLessThanOrEqual(sent + 1);
  });

  // A deploy: the connection closes, and the proxy answers 502 until the new process is up.
  it.each([502, 503, 429])('keeps the values on screen while the server answers %s, and carries on when it is back', async (status) => {
    let attempts = 0, closeConnection = () => {};
    const runtime = createDataRuntime({ baseURL: 'https://app.test', fetch: async (_input, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.session) return new Response(null, { status: 204 });
      attempts++;
      if (attempts === 2) return new Response('unavailable', { status });
      const sub = body.subscribe[0].id;
      return new Response(new ReadableStream<Uint8Array>({ start(controller) {
        const send = (event: string, data: unknown) => controller.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        send('session', { version: 1, session: 'session-' + attempts });
        send('value', { sub, value: { attempt: attempts }, seq: 1, stamp: { epoch: 'e' + attempts, key: '["orders"]', revision: 0 } });
        closeConnection = () => controller.close();
      } }), { headers: { 'content-type': 'text/event-stream', 'x-aw-multiplex': '1' } });
    } }); runtimes.push(runtime);
    const orders = runWithDataRuntime(runtime, () => createStreamingSource<{ attempt: number }>('/_fn/orders', {}, 'live')) as unknown as FetchResource<{ attempt: number }>;
    await waitFor(() => expect(orders.data?.attempt).toBe(1));

    closeConnection();
    await waitFor(() => expect(resourceController(orders).snapshot.error?.status).toBe(status), 3_000);
    expect(orders.data?.attempt).toBe(1);
    expect(resourceController(orders).snapshot.status).toBe('success');

    await waitFor(() => expect(orders.data?.attempt).toBe(3), 5_000);
    expect(resourceController(orders).snapshot.error).toBeNull();
    disposeFetchResource(orders);
  }, 15_000);

  it.each([true, false])('reconnects after a planned close and reads a new value (multiplexed: %s)', async (shared) => {
    const encoder = new TextEncoder();
    let attempts = 0;
    let retire = () => {};
    const runtime = createDataRuntime({ baseURL: 'https://rotate.test', fetch: async (input, init) => {
      const multiplexed = String(input).endsWith('/_aw/live');
      if (multiplexed && !shared) {
        return new Response(null, { status: 404 });
      }
      const body = multiplexed ? JSON.parse(String(init?.body)) : undefined;
      const attempt = ++attempts;
      const headers = new Headers({ 'content-type': 'text/event-stream' });
      if (multiplexed) {
        headers.set('x-aw-multiplex', '1');
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          function send(event: string, data: object): void {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          }
          if (multiplexed) {
            send('session', { version: 1, session: `session-${attempt}` });
          }
          send('value', {
            sub: body?.subscribe[0].id,
            value: attempt,
            seq: 1,
            stamp: { epoch: `instance-${attempt}`, key: '["orders"]', revision: 0 },
          });
          retire = () => {
            // An unplanned close would have to honor this retry delay.
            controller.enqueue(encoder.encode('retry: 11000\n\n: aw-reconnect\n\n'));
            controller.close();
          };
        },
      });
      return new Response(stream, { headers });
    } });
    runtimes.push(runtime);
    const orders = runWithDataRuntime(runtime, () => createStreamingSource<number>('/_fn/orders', {}, 'live')) as unknown as FetchResource<number>;
    await waitFor(() => expect(orders.data).toBe(1));
    retire();
    await waitFor(() => expect(orders.data).toBe(2), 3_000);
    expect(resourceController(orders).snapshot.error).toBeNull();
  });

  it('updates a refresh read in the browser when the outside data changes, on every transport',async()=>{
    let outside='pending';
    const router=createServerRouter({services:{},routes:createServerFunctionRoutes([{
      id:'status',path:'/_fn/status',method:'GET',parameters:[],live:()=>['status'],refresh:20,handler:async()=>({outside}),
    }])});
    for(const shared of [true,false]){
      outside='pending';
      const runtime=createDataRuntime({baseURL:'https://app.test',fetch:async(input,init)=>{
        if(!shared&&String(input).endsWith('/_aw/live'))return new Response(null,{status:404});
        return router.fetch(new Request(input,init));
      }});runtimes.push(runtime);
      const status=runWithDataRuntime(runtime,()=>createStreamingSource<{outside:string}>('/_fn/status',{},'live')) as unknown as FetchResource<{outside:string}>;
      await waitFor(()=>expect(status.data?.outside).toBe('pending'));
      outside='verified';
      await waitFor(()=>expect(status.data?.outside).toBe('verified'));
      disposeFetchResource(status);
    }
  });

  it('falls back to direct live SSE when the multiplex endpoint is unavailable',async()=>{
    let probes=0,direct=0;const controllers:ReadableStreamDefaultController<Uint8Array>[]=[];
    const runtime=createDataRuntime({baseURL:'https://old.test',fetch:async(input)=>{
      if(String(input).endsWith('/_aw/live')){probes++;return new Response(null,{status:404});}
      direct++;return new Response(new ReadableStream({start(controller){controllers.push(controller);controller.enqueue(new TextEncoder().encode(`event: value\ndata: {"value":${direct},"stamp":{"epoch":"e","key":"[1]","revision":0}}\n\n`));}}),{headers:{'content-type':'text/event-stream'}});
    }});runtimes.push(runtime);
    const one=runWithDataRuntime(runtime,()=>createStreamingSource('/_fn/one',{},'live')) as unknown as FetchResource<number>;
    await runtime.settle();expect(one.data).toBe(1);
    const two=runWithDataRuntime(runtime,()=>createStreamingSource('/_fn/two',{},'live')) as unknown as FetchResource<number>;
    await runtime.settle();expect(two.data).toBe(2);expect(probes).toBe(1);expect(direct).toBe(2);
  });
});

function wireFixture(){
  type Wire={controller:ReadableStreamDefaultController<Uint8Array>;body:{subscribe:{id:string;url:string}[]};cancelled:boolean};
  const wires:Wire[]=[],controls:{subscribe:{id:string;url:string}[];unsubscribe:string[]}[]=[];
  let expire=false,forbid=false;
  const emit=(wire:Wire,event:string,data:unknown)=>wire.controller.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
  const runtime=createDataRuntime({baseURL:'https://wire.test',fetch:async(_input,init)=>{
    const body=JSON.parse(String(init?.body));
    if(body.session){controls.push(body);return new Response(null,{status:forbid?403:expire?409:204});}
    let wire:Wire;
    return new Response(new ReadableStream<Uint8Array>({start(controller){wire={controller,body,cancelled:false};wires.push(wire);emit(wire,'session',{version:1,session:'session-'+wires.length});},cancel(){wire.cancelled=true;}}),
      {headers:{'content-type':'text/event-stream','x-aw-multiplex':'1'}});
  }});runtimes.push(runtime);
  const source=(name:string)=>runWithDataRuntime(runtime,()=>createStreamingSource<{count:number}>('/_fn/'+name,{},'live')) as unknown as FetchResource<{count:number}>;
  const stamp=(revision:number)=>({epoch:'e',key:'["value"]',revision});
  const value=(wire:Wire,id:string,count:number,revision=count)=>emit(wire,'value',{sub:id,value:{count},seq:1,stamp:stamp(revision)});
  return {runtime,wires,controls,emit,source,stamp,value,expire(){expire=true;},forbid(){forbid=true;}};
}

describe('multiplexed recovery and fault isolation',()=>{
  it('handles a failed retry from the error policy of an already loaded live query', async () => {
    const fixture = wireFixture();
    const query = fixture.source('desk');
    const source = query as unknown as ResolvedValue<{ count: number }>;

    function presentedRetry(message: string): () => Promise<unknown> {
      const presentation: { retry?: () => Promise<unknown> } = {};
      presentSourceValue(waitingSourceInputs([source]), {
        error({ error, retry }) {
          expect(error).toMatchObject({ status: 401, message });
          presentation.retry = retry;
        },
      });
      expect(presentation.retry).toBeFunction();
      return presentation.retry!;
    }

    const first = await waitFor(() => {
      expect(fixture.wires).toHaveLength(1);
      return fixture.wires[0]!;
    });
    const firstId = first.body.subscribe[0]!.id;
    fixture.value(first, firstId, 1);
    await waitFor(() => expect(query.data?.count).toBe(1));

    fixture.emit(first, 'error', { sub: firstId, status: 401, message: 'Session expired' });
    await waitFor(() => expect(query.error?.message).toBe('Session expired'));
    const attempt = presentedRetry('Session expired')();

    const second = await waitFor(() => {
      expect(fixture.wires).toHaveLength(2);
      return fixture.wires[1]!;
    });
    fixture.emit(second, 'error', {
      sub: second.body.subscribe[0]!.id, status: 401, message: 'Sign in required',
    });
    await waitFor(() => expect(query.error?.message).toBe('Sign in required'));

    // Let the browser-style ignored promise settle before testing explicit awaiting.
    await Bun.sleep(0);
    presentedRetry('Sign in required');
    await expect(attempt).rejects.toMatchObject({ status: 401, message: 'Sign in required' });
  });

  it('recovers only a mismatched baseline and ignores retired frames without resetting siblings',async()=>{
    const f=wireFixture(),one=f.source('one'),two=f.source('two');
    await waitFor(()=>expect(f.wires).toHaveLength(1));const wire=f.wires[0]!,[a,b]=wire.body.subscribe;
    f.value(wire,a!.id,0);f.value(wire,b!.id,0);await f.runtime.settle();
    f.emit(wire,'patch',{sub:a!.id,base:5,seq:6,stamp:f.stamp(1),patch:[]});
    await waitFor(()=>expect(f.controls).toHaveLength(1));
    expect(f.controls[0]!.unsubscribe).toEqual([a!.id]);const replacement=f.controls[0]!.subscribe[0]!.id;
    expect(replacement).not.toBe(a!.id);
    f.value(wire,a!.id,999); // Already retired, even if a delayed frame looks valid.
    f.emit(wire,'patch',{sub:b!.id,base:1,seq:2,stamp:f.stamp(1),patch:[{op:'replace',path:'/count',value:1}]});
    f.value(wire,replacement,2);await waitFor(()=>expect(one.data?.count).toBe(2));expect(two.data?.count).toBe(1);
    expect(f.wires).toHaveLength(1);
    f.emit(wire,'patch',{sub:replacement,base:9,seq:10,stamp:f.stamp(3),patch:[]});
    await waitFor(()=>expect(resourceController(one).snapshot.error?.message).toContain('baseline mismatch'));
    expect(two.data?.count).toBe(1);expect(f.wires).toHaveLength(1);
  });

  it('reconnects all active queries from full baselines without discarding optimistic holds or visible data',async()=>{
    const f=wireFixture(),one=f.source('one'),two=f.source('two');await waitFor(()=>expect(f.wires).toHaveLength(1));
    const first=f.wires[0]!;f.value(first,first.body.subscribe[0]!.id,0);f.value(first,first.body.subscribe[1]!.id,0);await f.runtime.settle();
    const release=resourceController(one).entry!.protection.protect();one.data!.count=100;
    first.controller.error(new TypeError('Network disconnected'));
    expect(one.data?.count).toBe(100);expect(two.data?.count).toBe(0);
    await waitFor(()=>expect(f.wires).toHaveLength(2),5000);const second=f.wires[1]!;
    f.value(second,second.body.subscribe[0]!.id,1);f.value(second,second.body.subscribe[1]!.id,1);
    await waitFor(()=>expect(two.data?.count).toBe(1));expect(one.data?.count).toBe(100);
    release([f.stamp(2)]);expect(one.data?.count).toBe(100);
    f.emit(second,'patch',{sub:second.body.subscribe[0]!.id,base:1,seq:2,stamp:f.stamp(2),patch:[{op:'replace',path:'/count',value:2}]});
    await waitFor(()=>expect(one.data?.count).toBe(2));
  });

  // A host that ends long responses drops a healthy connection every few minutes.
  it('reconnects as fast after the fourth drop as after the first', async () => {
    const f = wireFixture();
    const one = f.source('one');
    await waitFor(() => expect(f.wires).toHaveLength(1));

    const waits: number[] = [];
    const schedule = globalThis.setTimeout;
    globalThis.setTimeout = ((work: () => void, milliseconds = 0, ...rest: unknown[]) => {
      if (milliseconds >= 400) {
        waits.push(milliseconds);
        return schedule(work, 0);
      }
      return schedule(work, milliseconds, ...rest as []);
    }) as typeof setTimeout;

    try {
      for (let drop = 1; drop <= 4; drop++) {
        const wire = f.wires.at(-1)!;
        f.value(wire, wire.body.subscribe[0]!.id, drop);
        // Not `settle` or `waitFor`: they set timers of their own.
        for (let turn = 0; turn < 50 && one.data?.count !== drop; turn++) await new Promise((next) => schedule(next, 5));
        expect(one.data?.count).toBe(drop);
        wire.controller.close();
        for (let turn = 0; turn < 50 && f.wires.length === drop; turn++) await new Promise((next) => schedule(next, 5));
        expect(f.wires).toHaveLength(drop + 1);
      }
    } finally {
      globalThis.setTimeout = schedule;
    }
    // Up to the first wait, with a random part (`reconnectDelay`).
    expect(waits).toHaveLength(4);
    for (const wait of waits) {
      expect(wait).toBeGreaterThanOrEqual(500);
      expect(wait).toBeLessThanOrEqual(1000);
    }
  });

  it('recovers a lost server session and isolates declared query failures',async()=>{
    const f=wireFixture(),one=f.source('one');await waitFor(()=>expect(f.wires).toHaveLength(1));
    f.value(f.wires[0]!,f.wires[0]!.body.subscribe[0]!.id,0);await f.runtime.settle();
    f.expire();const two=f.source('two');
    await waitFor(()=>expect(f.wires).toHaveLength(2),5000);expect(one.data?.count).toBe(0);expect(f.wires[0]!.cancelled).toBe(true);
    const second=f.wires[1]!;
    const a=second.body.subscribe.find(item=>item.url.endsWith('/one'))!,b=second.body.subscribe.find(item=>item.url.endsWith('/two'))!;
    f.emit(second,'error',{sub:b.id,message:'Not allowed',status:403});f.value(second,a.id,1);
    await waitFor(()=>expect(one.data?.count).toBe(1));await waitFor(()=>expect(resourceController(two).snapshot.error?.status).toBe(403));
    expect(f.wires).toHaveLength(2);
  });

  // Signing in or out changes the cookie, so the server refuses the session the
  // old credentials opened. Every live query must survive on a fresh session.
  it('reopens the session when the server refuses its credentials instead of failing every query',async()=>{
    const f=wireFixture(),one=f.source('one');await waitFor(()=>expect(f.wires).toHaveLength(1));
    f.value(f.wires[0]!,f.wires[0]!.body.subscribe[0]!.id,0);await f.runtime.settle();
    f.forbid();const two=f.source('two');
    await waitFor(()=>expect(f.wires).toHaveLength(2),5000);expect(f.wires[0]!.cancelled).toBe(true);
    const second=f.wires[1]!;
    const a=second.body.subscribe.find(item=>item.url.endsWith('/one'))!,b=second.body.subscribe.find(item=>item.url.endsWith('/two'))!;
    f.value(second,a.id,1);f.value(second,b.id,2);
    await waitFor(()=>expect(one.data?.count).toBe(1));await waitFor(()=>expect(two.data?.count).toBe(2));
    expect(resourceController(one).snapshot.error).toBeNull();expect(resourceController(two).snapshot.error).toBeNull();
  });

  it('does not open a connection for sources disposed before the initial batch',async()=>{
    const f=wireFixture(),source=f.source('one');disposeFetchResource(source);await Promise.resolve();await Promise.resolve();expect(f.wires).toHaveLength(0);
  });

  it('makes malformed connection frames terminal instead of reconnecting in a loop',async()=>{
    const f=wireFixture(),source=f.source('one');await waitFor(()=>expect(f.wires).toHaveLength(1));
    f.emit(f.wires[0]!,'value',{value:1});
    await waitFor(()=>expect(resourceController(source).snapshot.error?.message).toContain('subscription identity'));
    expect(f.wires).toHaveLength(1);expect(f.wires[0]!.cancelled).toBe(true);
  });
});

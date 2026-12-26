import { describe, expect, it, vi } from 'bun:test';
import { createCoreDataRuntime } from '../src/runtime-core';
import { enableDataReads } from '../src/read-resource';
import { exposeDataRuntime } from '../src/client';
import { enableDataSerialization } from '../src/serialization';
import { enableDataRestoration, deliverStreamedDataState, endDataStream } from '../src/restoration';
import { getActiveDataRuntime, runWithDataRuntime } from '../src';

describe('optional data transfer producer', () => {
  it('does not fingerprint validators for client requests without transfer support', async () => {
    const validate = (value: unknown) => ({value});
    const fingerprint = vi.fn(() => { throw new Error('client must not fingerprint'); });
    validate.toString = fingerprint;
    const runtime = createCoreDataRuntime({fetch: async () => Response.json('ready')});
    try {
      const source = runtime.$fetch('/user', {validate: {
        '~standard': {version: 1, vendor: 'test', validate},
      }});
      await runtime.settle();
      expect(source.data).toBe('ready');
      expect(fingerprint).not.toHaveBeenCalled();
    } finally {runtime.clear();}
  });

  it('transfers earlier URL requests through serialization-only installation', async () => {
    const runtime = createCoreDataRuntime({fetch: async () => Response.json({id: 7})});
    const target = new URL('https://app.test/_fn/stories/story?id=7');
    const source = runtime.$fetch(target);
    try {
      await runtime.settle();
      target.pathname = '/_fn/changed';
      target.search = '?id=99';
      const producer = enableDataSerialization(runtime);
      expect(runtime).toBe(producer);
      const state = producer.serializeState();
      expect(state.sources).toHaveLength(1);
      expect(state.sources[0]!.snapshot).toEqual({status:'success',data:{id:7},revalidate:false});
      expect(source.data).toEqual({id:7});
      const fetcher = vi.fn(async () => Response.json({id:99}));
      const consumer = enableDataRestoration(createCoreDataRuntime({fetch: fetcher}));
      try {
        consumer.restoreState(state);
        expect(consumer.$fetch(new URL('https://app.test/_fn/stories/story?id=7')).data).toEqual({id:7});
        expect(fetcher).not.toHaveBeenCalled();
      } finally {consumer.clear();}
    } finally {runtime.clear();}
  });

  it('exposes serialization on the same store after requests and reads already exist', async () => {
    const fetcher = vi.fn(async () => Response.json({name:'Ada'}));
    const core = createCoreDataRuntime({fetch:fetcher});
    const fetched = core.$fetch('/user');
    const reads = enableDataReads(core);
    const read = reads.$read(Promise.resolve('ready'));
    expect(core).toBe(reads);
    expect('serializeState' in reads).toBe(false);
    await expect(core.settle()).resolves.toBe(true);
    const runtime = exposeDataRuntime(core);
    try {
      expect(core).toBe(runtime);
      expect(exposeDataRuntime(core)).toBe(runtime);
      expect(runWithDataRuntime(runtime, () => getActiveDataRuntime())).toBe(runtime);
      expect(runtime.serializeState().sources).toHaveLength(1);
      expect(runtime.serializeState().sources[0]!.snapshot).toEqual({
        status:'success',data:{name:'Ada'},revalidate:false,
      });
      expect(fetched.data).toEqual({name:'Ada'});
      fetched.update(() => ({name:'Grace'}));
      expect(fetched.data).toEqual({name:'Grace'});
      fetched.mutate(value => { (value as {name:string}).name = 'Ada'; });
      expect(read.data).toBe('ready');
      expect(fetcher).toHaveBeenCalledTimes(1);
      const restoredFetch = vi.fn(async () => Response.json({name:'wrong'}));
      const restored = exposeDataRuntime(createCoreDataRuntime({fetch:restoredFetch}));
      try {
        restored.restoreState(runtime.serializeState());
        expect(restored.$fetch('/user').data).toEqual({name:'Ada'});
        expect(restoredFetch).not.toHaveBeenCalled();
      } finally { restored.clear(); }
      runtime.clear();
      expect(runtime.serializeState()).toEqual({formatVersion:1,sources:[]});
    } finally { runtime.clear(); }
  });

  it('waits for streamed outcomes instead of refetching, and fetches what never arrives', async () => {
    const server = exposeDataRuntime(createCoreDataRuntime({fetch:async () => Response.json({name:'Ada'})}));
    const pending = exposeDataRuntime(createCoreDataRuntime({fetch:() => new Promise<Response>(() => {})}));
    const browserFetch = vi.fn(async () => Response.json({name:'browser'}));
    const browser = exposeDataRuntime(createCoreDataRuntime({fetch:browserFetch}));
    try {
      server.$fetch('/user');
      server.$fetch('/team');
      await server.settle();
      pending.$fetch('/user');
      pending.$fetch('/team');
      const streamed = pending.serializeState();
      browser.restoreState({...streamed, sources: streamed.sources.map(record =>
        ({...record, snapshot: {status:'pending' as const, streamed:true}}))});
      const user = browser.$fetch<{name:string}>('/user');
      const team = browser.$fetch<{name:string}>('/team');
      await Promise.resolve();
      expect(browserFetch).not.toHaveBeenCalled();

      const delivered = server.serializeState().sources.filter(record => record.sourceId === streamed.sources[0]!.sourceId);
      deliverStreamedDataState(browser, {formatVersion:1, sources:delivered});
      expect([user.data, team.data].filter(Boolean)).toEqual([{name:'Ada'}]);
      expect(browserFetch).not.toHaveBeenCalled();

      endDataStream(browser);
      await browser.settle();
      expect(browserFetch).toHaveBeenCalledTimes(1);
      expect([user.data, team.data]).toContainEqual({name:'browser'});
    } finally {
      server.clear();
      pending.clear();
      browser.clear();
    }
  });

  it('keeps serialization safety checks and excludes rich data without invoking getters', async () => {
    const runtime = exposeDataRuntime(createCoreDataRuntime({fetch:async () => Response.json({ok:true})}));
    const resource = runtime.$fetch<Record<string,unknown>>('/user');
    try {
      await runtime.settle();
      const getter = vi.fn(() => 'private');
      resource.update(() => Object.defineProperty({}, 'secret', {get:getter,enumerable:true}));
      expect(runtime.serializeState().sources).toEqual([]);
      expect(getter).not.toHaveBeenCalled();
      resource.update(() => ({date:new Date()}));
      expect(runtime.serializeState().sources).toEqual([]);
      const cycle: Record<string,unknown> = {};
      cycle.self = cycle;
      resource.update(() => cycle);
      expect(runtime.serializeState().sources).toEqual([]);
    } finally { runtime.clear(); }
  });

  it('transfers parsed JSON a component changed in place only while it is still JSON', async () => {
    // Parsed data has no getters, symbols or hidden properties, but what is put into it can. It was
    // checked without looking for them, so one that threw failed the page (a review of #28).
    const getter = vi.fn(() => { throw new Error('read'); });
    type Data = Record<string, unknown> & { list: unknown[]; deep: Record<string, unknown> };
    const change = async (edit: (data: Data) => void): Promise<number> => {
      const runtime = exposeDataRuntime(createCoreDataRuntime({fetch: async () => Response.json({list: [1, 'two', null], deep: {on: true}})}));
      const resource = runtime.$fetch<Data>('/user');
      try {
        await runtime.settle();
        edit(resource.data!);
        return runtime.serializeState().sources.length;
      } finally { runtime.clear(); }
    };
    const kept: ((data: Data) => void)[] = [
      () => {}, data => { data.list.push({more: [1]}); }, data => { data.deep.same = data.list; }, data => { delete data.deep.on; },
      data => { data.deep.plain = Object.assign(Object.create(null) as object, {on: 1}); },
    ];
    for (const edit of kept) expect(await change(edit)).toBe(1);
    const lost: ((data: Data) => void)[] = [
      data => { data.date = new Date(); }, data => { data.deep.none = undefined; }, data => { data.deep.count = NaN; },
      data => { data.list[5] = 1; }, data => { (data.list as unknown as Record<string, unknown>).total = 3; },
      data => { data.deep.up = data; }, data => { data.list.push(() => 1); }, data => { data.deep.set = new Set([1]); }, data => { data.list.push(10n); },
      data => { Object.defineProperty(data.deep, 'secret', {get: getter, enumerable: true}); },
      data => { Object.defineProperty(data.list, 0, {get: getter, enumerable: true}); },
      data => { Object.defineProperty(data.deep, 'secret', {set: () => {}, enumerable: true}); },
      data => { Object.defineProperty(data.deep, 'secret', {value: 1, enumerable: false}); },
      data => { (data.deep as Record<symbol, unknown>)[Symbol('mark')] = 1; },
      data => { (data.list as unknown as Record<symbol, unknown>)[Symbol('mark')] = 1; },
    ];
    for (const edit of lost) expect([await change(edit), String(edit)]).toEqual([0, String(edit)]);
    expect(getter).not.toHaveBeenCalled();
  });

  it.each(['refresh', 'update', 'abort'] as const)('ignores late stream outcomes after client %s', async operation => {
    const server = exposeDataRuntime(createCoreDataRuntime({fetch:async () => Response.json('server')}));
    const fetcher = vi.fn(async () => Response.json('client'));
    const browser = exposeDataRuntime(createCoreDataRuntime({fetch:fetcher}));
    try {
      server.$fetch('/stream');
      await server.settle();
      const state = server.serializeState();
      browser.restoreState({...state, sources:state.sources.map(record => ({...record, snapshot:{status:'pending', streamed:true}}))});
      const resource = browser.$fetch<string>('/stream');
      if (operation === 'refresh') await resource.refresh();
      else if (operation === 'update') resource.update(() => 'local');
      else resource.abort();
      deliverStreamedDataState(browser, state);
      endDataStream(browser);
      await browser.settle();
      expect(resource.data).toBe(operation === 'refresh' ? 'client' : operation === 'update' ? 'local' : undefined);
      expect(resource.pending).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(operation === 'refresh' ? 1 : 0);
    } finally {server.clear();browser.clear();}
  });

  it('delivers a streamed outcome to separate uncached consumers', async () => {
    const server = exposeDataRuntime(createCoreDataRuntime({fetch:async () => Response.json('server')}));
    const fetcher = vi.fn(async () => Response.json('client'));
    const browser = exposeDataRuntime(createCoreDataRuntime({fetch:fetcher}));
    try {
      server.$fetch('/stream', {cache:false});
      await server.settle();
      const state = server.serializeState();
      browser.restoreState({...state, sources:state.sources.map(record => ({...record, snapshot:{status:'pending', streamed:true}}))});
      const first = browser.$fetch<string>('/stream', {cache:false});
      const second = browser.$fetch<string>('/stream', {cache:false});
      expect(fetcher).not.toHaveBeenCalled();
      deliverStreamedDataState(browser, state);
      endDataStream(browser);
      expect([first.data,second.data]).toEqual(['server','server']);
      expect(fetcher).not.toHaveBeenCalled();
    } finally {server.clear();browser.clear();}
  });
});

import { describe, expect, it, spyOn } from 'bun:test';
import { LiveProtection } from '../src/live-protocol';
import { liveDiagnosticName } from '../src/live-diagnostics';

const stamp = (revision: number, epoch = 'server', key = '["notes"]') => ({ revision, epoch, key });

describe('live delivery diagnostics', () => {
  it('distinguishes live functions sharing an invalidation key using names, not request paths', () => {
    const previous = process.env.NODE_ENV; process.env.NODE_ENV = 'development';
    const debug = spyOn(console, 'debug').mockImplementation(() => {});
    try {
      for (const source of ['/_fn/notes/getNotes', '/_fn/notes/getSummary']) {
        const protection = new LiveProtection(() => {}, { source: liveDiagnosticName(source + '?private=secret'), method: 'GET' });
        protection.receive([], stamp(0)); protection.protect()();
      }
      const starts = debug.mock.calls.filter(call => call[0] === '[auwla:live] protection-started');
      expect(starts.map(call => call[1])).toEqual([
        { source: 'getNotes', method: 'GET', key: '["notes"]', pending: 1 },
        { source: 'getSummary', method: 'GET', key: '["notes"]', pending: 1 },
      ]);
      expect(JSON.stringify(debug.mock.calls)).not.toContain('/_fn/');
      expect(JSON.stringify(debug.mock.calls)).not.toContain('secret');
    } finally {
      debug.mockRestore();
      if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
    }
  });
  it('says which applied frame is the read\'s first: what the server sends a page that starts following', () => {
    const previous = process.env.NODE_ENV; process.env.NODE_ENV = 'development';
    const debug = spyOn(console, 'debug').mockImplementation(() => {});
    try {
      const protection = new LiveProtection(() => {}, { source: 'getNotes', method: 'GET' });
      protection.receive(['a'], stamp(2));
      protection.receive(['a', 'b'], stamp(3));
      const applied = debug.mock.calls.filter(call => call[0] === '[auwla:live] snapshot-applied').map(call => (call[1] as { first: boolean }).first);
      expect(applied).toEqual([true, false]);
    } finally {
      debug.mockRestore();
      if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
    }
  });
  it('explains pending holds, stale confirmations, unrelated keys, new epochs, and successful delivery without logging payloads', () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    const debug = spyOn(console, 'debug').mockImplementation(() => {});
    const values: unknown[] = [];
    try {
      const protection = new LiveProtection(value => values.push(value));
      protection.receive('private payload', stamp(0));
      const release = protection.protect();
      protection.receive('buffered payload', stamp(1));
      release([stamp(3), stamp(9, 'server', '["users"]')]);
      expect(values).toEqual(['private payload']);
      protection.receive('confirmed payload', stamp(3));
      protection.receive('older payload', stamp(2));
      protection.receive('new instance payload', stamp(0, 'new-instance'));
      expect(values).toEqual(['private payload', 'confirmed payload', 'new instance payload']);
      const calls = debug.mock.calls;
      expect(calls).toContainEqual(['[auwla:live] snapshot-held', {
        reason: 'optimistic-pending', stamp: stamp(1), pending: 1,
      }]);
      expect(calls).toContainEqual(['[auwla:live] snapshot-held', {
        reason: 'awaiting-mutation-confirmation', stamp: stamp(1), required: stamp(3),
      }]);
      expect(calls).toContainEqual(['[auwla:live] confirmation-ignored', {
        reason: 'unrelated-key', queryKey: '["notes"]', mutationKey: '["users"]',
      }]);
      expect(calls.some(call => call[0] === '[auwla:live] snapshot-rejected')).toBe(true);
      expect(calls.some(call => call[0] === '[auwla:live] confirmation-epoch-changed')).toBe(true);
      // Not the read's first frame: the devtools tell a first value from a change.
      expect(calls.at(-1)).toEqual(['[auwla:live] snapshot-applied', { stamp: stamp(0, 'new-instance'), first: false }]);
      expect(JSON.stringify(calls)).not.toContain('payload');
    } finally {
      debug.mockRestore();
      if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
    }
  });

  it('does not let a throwing diagnostic console prevent delivery or release', () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    const debug = spyOn(console, 'debug').mockImplementation(() => { throw new Error('Console extension failed'); });
    const values: unknown[] = [];
    try {
      const protection = new LiveProtection(value => values.push(value));
      const release = protection.protect();
      protection.receive(1, stamp(1));
      release(); release();
      expect(values).toEqual([1]);
    } finally {
      debug.mockRestore();
      if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
    }
  });

  it.each(['production', 'test', undefined])('does not log outside development (%s)', environment => {
    const previous = process.env.NODE_ENV;
    if (environment === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = environment;
    const debug = spyOn(console, 'debug').mockImplementation(() => {});
    try {
      const protection = new LiveProtection(() => {});
      protection.receive(0, stamp(0));
      const release = protection.protect();
      protection.receive(1, stamp(1));
      release([stamp(2)]);
      protection.receive(2, stamp(2));
      expect(debug).not.toHaveBeenCalled();
    } finally {
      debug.mockRestore();
      if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
    }
  });
});

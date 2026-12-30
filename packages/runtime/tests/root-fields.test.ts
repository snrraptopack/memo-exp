/** A root of which only some fields are read hears of edits below those, and of no others. */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import {
  createApplicationRuntime,
  getExtensionStore,
  registerEntity,
  runWithApplicationRuntime,
  type ApplicationRuntime,
  type Entity,
} from '../src/kernel';
import { checkMutationRoots, deleteMutation, editArray, mutatedSince, mutationTarget, mutationTime, observeMutation, watchMutationRoots, type Fields } from '../src/mutation';

let runtime: ApplicationRuntime;
let notices = 0;

beforeEach(() => {
  runtime = createApplicationRuntime();
  notices = 0;
});

afterEach(() => runtime.dispose());

function watch(read: () => unknown, fields: Fields): Entity {
  const entity = { id: 'bubble', parent: null, render() {} };
  registerEntity(entity);
  watchMutationRoots(entity, [{ read, notify: () => notices++, fields }]);
  return entity;
}

function store(object: object, key: PropertyKey, value: unknown): void {
  mutationTarget(object, key, () => {}).value = value;
}

function push(array: unknown[], ...items: unknown[]): void {
  editArray(array, 'push', items, () => {});
}

/** How many edits `run` is told of. */
function heard(run: () => void): number {
  const before = notices;
  run();
  return notices - before;
}

function isIndexed(object: object): boolean {
  const index = getExtensionStore<{ holders: WeakMap<object, Set<unknown>> }>('aw:mutation-roots', () => {
    throw new Error('Nothing is watched yet.');
  });
  return (index.holders.get(object)?.size ?? 0) > 0;
}

function chatOf(messages: number) {
  return {
    title: 'Ama',
    members: [{ id: 'ama', seen: 0 }] as object[],
    messages: Array.from({ length: messages }, (_, id) => ({ id, text: 'hi' })) as object[],
  };
}

it('hears of the fields it reads, and does not index the rest', () => {
  runWithApplicationRuntime(runtime, () => {
    const chat = chatOf(3);
    watch(() => chat, { title: 1, members: 1 });
    expect(heard(() => push(chat.messages, { id: 3 }))).toBe(0);
    expect(heard(() => store(chat.messages[0]!, 'text', 'edited'))).toBe(0);
    expect(heard(() => store(chat, 'messages', []))).toBe(0);
    expect(isIndexed(chat.messages)).toBe(false);

    expect(heard(() => store(chat, 'title', 'Kofi'))).toBe(1);
    expect(heard(() => store(chat.members[0]!, 'seen', 1))).toBe(1);
    expect(heard(() => push(chat.members, { id: 'kofi', seen: 0 }))).toBe(1);
    expect(heard(() => store(chat.members[1]!, 'seen', 1))).toBe(1);
    expect(heard(() => store(chat, 'members', [{ id: 'esi', seen: 0 }]))).toBe(1);
    expect(heard(() => store(chat.members[0]!, 'seen', 1))).toBe(1);
  });
});

it('hears of a field that was not there before', () => {
  runWithApplicationRuntime(runtime, () => {
    const chat: { title: string; peer?: { name: string } } = { title: 'Ama' };
    watch(() => chat, { peer: 1 });
    expect(heard(() => store(chat, 'title', 'Kofi'))).toBe(0);
    expect(heard(() => store(chat, 'peer', { name: 'Esi' }))).toBe(1);
    expect(heard(() => store(chat.peer!, 'name', 'Efua'))).toBe(1);
  });
});

it('follows everything once a field leads back to the whole', () => {
  runWithApplicationRuntime(runtime, () => {
    const chat = chatOf(1);
    store(chat.members[0]!, 'chat', chat);
    watch(() => chat, { members: 1 });
    expect(heard(() => push(chat.messages, { id: 1 }))).toBe(1);
  });
  runWithApplicationRuntime(runtime, () => {
    const chat = chatOf(1);
    watch(() => chat, { members: 1 });
    expect(heard(() => push(chat.messages, { id: 1 }))).toBe(0);
    // The way back can come later, too.
    expect(heard(() => push(chat.members, { id: 'kofi', chat }))).toBe(1);
    expect(heard(() => push(chat.messages, { id: 2 }))).toBe(1);
  });
});

it('follows everything of an object whose fields may be read from others', () => {
  runWithApplicationRuntime(runtime, () => {
    class Chat {
      all = [{ id: 'ama' }];
      get members() { return this.all; }
    }
    const chat = new Chat();
    watch(() => chat, { members: 1 });
    expect(heard(() => store(chat.all[0]!, 'id', 'kofi'))).toBe(1);
  });
});

it('follows an array as a whole, and still only some fields of what holds it', () => {
  runWithApplicationRuntime(runtime, () => {
    const chat = chatOf(1);
    watch(() => chat, { messages: { length: 1 } });
    expect(heard(() => store(chat, 'title', 'Kofi'))).toBe(0);
    expect(heard(() => store(chat.members[0]!, 'seen', 1))).toBe(0);
    expect(heard(() => push(chat.messages, { id: 1, text: 'hi' }))).toBe(1);
    expect(heard(() => store(chat, 'messages', []))).toBe(1);
    expect(heard(() => push(chat.messages, { id: 2, text: 'hi' }))).toBe(1);
  });
});

it('goes further into a field of which only some fields are read', () => {
  runWithApplicationRuntime(runtime, () => {
    const props = { chat: chatOf(2), message: { id: 1, reactions: [] as unknown[] } };
    watch(() => props, { chat: { members: 1 }, message: 1 });
    expect(heard(() => push(props.chat.messages, { id: 2 }))).toBe(0);
    expect(heard(() => store(props.chat, 'title', 'Kofi'))).toBe(0);
    expect(heard(() => push(props.message.reactions, { emoji: '❤️' }))).toBe(1);
    expect(heard(() => store(props.chat.members[0]!, 'seen', 1))).toBe(1);
  });
});

it('hears of the new value of a root that is another object now', () => {
  runWithApplicationRuntime(runtime, () => {
    const [first, second] = [chatOf(1), chatOf(1)];
    let chat = first;
    const entity = watch(() => chat, { members: 1 });
    expect(heard(() => store(first.members[0]!, 'seen', 1))).toBe(1);
    chat = second;
    // As the component does that was given another one.
    checkMutationRoots(entity);
    expect(heard(() => store(second.members[0]!, 'seen', 1))).toBe(1);
    expect(heard(() => push(second.messages, { id: 1 }))).toBe(0);
    expect(heard(() => store(first.members[0]!, 'seen', 2))).toBe(0);
  });
});

it('looks for edits since a time below the fields that are read only', () => {
  runWithApplicationRuntime(runtime, () => {
    const props = { chat: chatOf(2), message: { id: 1 } };
    const fields: Fields = { chat: { members: 1 }, message: 1 };
    const time = mutationTime();
    push(props.chat.messages, { id: 2 });
    expect(mutatedSince(props, time)).toBe(true);
    expect(mutatedSince(props, time, fields)).toBe(false);
    store(props.chat.members[0]!, 'seen', 1);
    expect(mutatedSince(props, time, fields)).toBe(true);
    const later = mutationTime();
    expect(mutatedSince(props, later, fields)).toBe(false);
    store(props.message, 'id', 2);
    expect(mutatedSince(props, later, fields)).toBe(true);
  });
});

it('knows which fields of an object were stored since a time', () => {
  runWithApplicationRuntime(runtime, () => {
    const chat: Record<string, unknown> = chatOf(1);
    const fields: Fields = { title: 1, members: 1 };
    const start = mutationTime();
    expect(mutatedSince(chat, start, fields)).toBe(false);
    store(chat, 'draft', 'He');
    store(chat, 'messages', []);
    expect(mutatedSince(chat, start, fields)).toBe(false);
    expect(mutatedSince(chat, start)).toBe(true);
    store(chat, 'title', 'Kofi');
    store(chat, 'draft', 'Hello');
    expect(mutatedSince(chat, start, fields)).toBe(true);
    const later = mutationTime();
    store(chat, 'draft', '');
    expect(mutatedSince(chat, later, fields)).toBe(false);

    // Which field a deletion or a setter changed is not kept.
    deleteMutation(chat, 'members', () => {});
    store(chat, 'draft', 'a');
    expect(mutatedSince(chat, later, fields)).toBe(true);
    const last = mutationTime();
    Object.defineProperty(chat, 'name', { configurable: true, get: () => chat.title, set(name) { chat.title = name; } });
    store(chat, 'name', 'Esi');
    expect(mutatedSince(chat, last, fields)).toBe(true);
  });
});

it('asks nothing of a proxy that was revoked', () => {
  runWithApplicationRuntime(runtime, () => {
    const { proxy, revoke } = Proxy.revocable<Record<string, unknown>>({ title: 'Ama' }, {});
    const start = mutationTime();
    expect(mutatedSince(proxy, start, { title: 1 })).toBe(false);
    // A function that the app hands it to revokes it.
    const call = observeMutation([() => proxy], [() => {}]);
    revoke();
    expect(() => call.finish(undefined)).not.toThrow();
    expect(mutatedSince(proxy, start, { title: 1 })).toBe(true);
  });
});

it('counts an object with very many stored fields as edited as a whole', () => {
  runWithApplicationRuntime(runtime, () => {
    const byId: Record<string, unknown> = {};
    const start = mutationTime();
    expect(mutatedSince(byId, start, { first: 1 })).toBe(false);
    store(byId, 'first', 1);
    for (let id = 0; id < 100; id++) store(byId, `id${id}`, id);
    expect(mutatedSince(byId, start, { first: 1 })).toBe(true);
    const later = mutationTime();
    store(byId, 'other', 1);
    expect(mutatedSince(byId, later, { first: 1 })).toBe(false);
  });
});

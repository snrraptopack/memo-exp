/** `Jsonified`: what a server function's value is in the browser. Checked by `bun check`. */
import type { Jsonified } from '../src/index';
import type { PageContent } from '@memoized-dom/runtime';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
function expectType<T extends true>(_value?: T): void {}

class Account {
  name = 'Ada';
  greet(): string { return this.name; }
}

interface Row {
  id: number;
  createdAt: Date;
  deletedAt: Date | null;
  tags: Set<string>;
  byId: Map<string, number>;
  note?: string;
  render: () => string;
  owner: Account;
  readonly history: readonly { at: Date; amount: number }[];
}

type Sent = Jsonified<Row>;
expectType<Equal<Sent['id'], number>>();
expectType<Equal<Sent['createdAt'], string>>();
expectType<Equal<Sent['deletedAt'], string | null>>();
expectType<Equal<Sent['tags'], Record<string, never>>>();
expectType<Equal<Sent['byId'], Record<string, never>>>();
expectType<Equal<Sent['note'], string | undefined>>();
expectType<Equal<'render' extends keyof Sent ? true : false, false>>();
expectType<Equal<Sent['owner'], { name: string }>>();
expectType<Equal<Sent['history'], { at: string; amount: number }[]>>();

expectType<Equal<Jsonified<string>, string>>();
expectType<Equal<Jsonified<Date>, string>>();
expectType<Equal<Jsonified<URL>, string>>();
expectType<Equal<Jsonified<undefined>, undefined>>();
expectType<Equal<Jsonified<bigint>, never>>();
expectType<Equal<Jsonified<[Date, () => void]>, [string, null]>>();
expectType<Equal<Jsonified<unknown>, unknown>>();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
expectType<Equal<Jsonified<any>, any>>();
expectType<Equal<Jsonified<PageContent>, PageContent>>();

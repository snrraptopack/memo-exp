import type { ChatRow, Person, Post, Thread } from '../../shared/types';
import { define } from '../define';
import { chatRows, people, posts, threadOf } from '../made-up';

/** About what a server takes that is not next door. */
function theWay(): Promise<void> {
  return new Promise((done) => setTimeout(done, 120));
}

export const getChats = define.function({
  async get(): Promise<ChatRow[]> {
    await theWay();
    return chatRows();
  },
});

export const getThread = define.function({
  async get(_ctx, id: string): Promise<Thread> {
    await theWay();
    return threadOf(id);
  },
});

export const getPosts = define.function({
  async get(): Promise<Post[]> {
    await theWay();
    return posts();
  },
});

export const getPeople = define.function({
  async get(): Promise<Person[]> {
    await theWay();
    return people();
  },
});

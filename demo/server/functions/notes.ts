// Server functions run only on the server. The browser imports the same names from
// `#server-functions`, where each one is a request to this server.
import type { StandardSchemaV1 } from '@auwla/data';
import {noteInput} from "#server/utils/validate"
import { define } from '#server/define';

export const getNotes = define.function({
  async get({ services }) {
    return services.notes.list();
  },

  // Readers of `getNotes` stay current: a function whose `updates` names this key sends them the
  // new list when it succeeds.
  live: () => ['notes'],
});


export const addNote = define.function({
  //input: noteInput,
  async post({ services }, text:string) {
    return services.notes.add(text);
  },
  updates: () => ['notes'],
});

export const removeNote = define.function({
  async post({services},id:number){
    return services.notes.remove(id)
  },

  updates : ()=> ['notes']
})
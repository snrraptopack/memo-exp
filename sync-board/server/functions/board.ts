import { replyToSocket } from '@auwla/server';
import { z } from 'zod';
import { addEntry, readEntries } from '../board/entries';
import { define } from '../define';
import { entryText, roomName } from '../helpers/inputs';

export const currentInstance = define.function({
  async get({ services }) {
    return services.instance;
  },
});

export const listNotes = define.function({
  async get({ services }, room: string) {
    return readEntries(services.database, roomName.parse(room), 'note');
  },

  live: (_context, room) => ['board', room, 'notes'],
});

export const saveNote = define.function({
  input: z.object({ room: roomName, text: entryText }),

  async post({ services }, { room, text }) {
    return addEntry(services.database, room, 'note', text, services.instance);
  },

  updates: (_context, { room }) => ['board', room, 'notes'],
});

export const joinBoard = define.function({
  live: (_context, room: string) => ['board', room, 'messages'],

  websocket({ services }, room: string) {
    const name = roomName.parse(room);

    return {
      async initial() {
        const entries = await readEntries(services.database, name, 'message');
        return { entries, instance: services.instance };
      },

      async message(text: string) {
        const result = entryText.safeParse(text);
        if (!result.success) {
          return replyToSocket({ error: 'Write a message of 1 to 400 characters.' });
        }

        return addEntry(services.database, name, 'message', result.data, services.instance);
      },
    };
  },
});

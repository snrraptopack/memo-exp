const sessionLifetime = 30 * 60 * 1000;
const sessionLimit = 512;
const noteLimit = 12;

interface Note {
  id: string;
  text: string;
}

interface NoteSession {
  expires: number;
  notes: Note[];
}

const sessions = new Map<string, NoteSession>();

export function openNoteSession(): string {
  const now = Date.now();

  for (const [id, session] of sessions) {
    if (session.expires <= now) {
      sessions.delete(id);
    }
  }

  if (sessions.size >= sessionLimit) {
    const oldest = sessions.keys().next().value;
    if (oldest !== undefined) {
      sessions.delete(oldest);
    }
  }

  const id = crypto.randomUUID();
  sessions.set(id, { expires: now + sessionLifetime, notes: [] });
  return id;
}

function currentSession(id: string): NoteSession | undefined {
  const session = sessions.get(id);
  if (session !== undefined && session.expires <= Date.now()) {
    sessions.delete(id);
    return undefined;
  }

  return session;
}

export function listNotes(sessionId: string): Note[] {
  return currentSession(sessionId)?.notes ?? [];
}

export function saveNote(sessionId: string, text: string): Note | undefined {
  const session = currentSession(sessionId);
  if (session === undefined) {
    return undefined;
  }

  const note = { id: crypto.randomUUID(), text };
  session.notes = [note, ...session.notes].slice(0, noteLimit);
  return note;
}

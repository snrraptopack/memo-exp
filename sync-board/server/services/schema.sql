CREATE TABLE IF NOT EXISTS auwla_sync_entries (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('note', 'message')),
  text text NOT NULL,
  instance text NOT NULL
);

CREATE INDEX IF NOT EXISTS auwla_sync_entries_room_kind_id
  ON auwla_sync_entries (room, kind, id DESC);

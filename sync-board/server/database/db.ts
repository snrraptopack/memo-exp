import postgres from 'postgres';

let client: ReturnType<typeof postgres> | undefined;

export function database() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('Set DATABASE_URL to a Postgres connection with LISTEN support.');
  }

  const { hostname } = new URL(url);
  if (hostname.endsWith('.neon.tech') && hostname.split('.')[0]?.endsWith('-pooler')) {
    throw new Error('DATABASE_URL points to Neon’s pooled endpoint. Copy the direct URL with Connection pooling turned off so LISTEN and NOTIFY can deliver updates.');
  }

  client ??= postgres(url, { max: 3 });
  return client;
}

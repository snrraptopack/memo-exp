import { env } from 'cloudflare:workers';

// ICE servers for WebRTC calls. STUN finds a direct path between two browsers; when their networks
// don't allow one (mobile data, strict routers, offices), only a TURN relay connects them.
//
// Kasa uses Cloudflare's TURN service when TURN_KEY_ID and TURN_KEY_API_TOKEN are set (create a
// key under Realtime → TURN in the Cloudflare dashboard). Any other TURN server works too, through
// TURN_URLS (comma-separated), TURN_USERNAME and TURN_CREDENTIAL. Without either, calls only
// connect between networks that allow a direct path.

type Secrets = {
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
  TURN_URLS?: string;
  TURN_USERNAME?: string;
  TURN_CREDENTIAL?: string;
};

export type IceServer = { urls: string | string[]; username?: string; credential?: string };

const PUBLIC_STUN: IceServer[] = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
];

/** How long relay credentials last: longer than any call. */
const CREDENTIAL_TTL_SECONDS = 6 * 60 * 60;

export async function iceServersFor(userId: string): Promise<{ servers: IceServer[]; relay: boolean }> {
  const secrets = env as unknown as Secrets;

  if (secrets.TURN_KEY_ID && secrets.TURN_KEY_API_TOKEN) {
    try {
      const response = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${secrets.TURN_KEY_ID}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${secrets.TURN_KEY_API_TOKEN}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ ttl: CREDENTIAL_TTL_SECONDS, customIdentifier: userId }),
        },
      );
      if (response.ok) {
        const body = await response.json() as { iceServers?: IceServer[] };
        if (Array.isArray(body.iceServers) && body.iceServers.length > 0) {
          return { servers: body.iceServers, relay: true };
        }
      }
      console.error(`kasa: Cloudflare TURN answered ${response.status}; calls fall back to STUN only`);
    } catch (failure) {
      console.error('kasa: Cloudflare TURN unreachable; calls fall back to STUN only', failure);
    }
  }

  if (secrets.TURN_URLS && secrets.TURN_USERNAME && secrets.TURN_CREDENTIAL) {
    const urls = secrets.TURN_URLS.split(',').map((url) => url.trim()).filter((url) => url !== '');
    return {
      servers: [...PUBLIC_STUN, { urls, username: secrets.TURN_USERNAME, credential: secrets.TURN_CREDENTIAL }],
      relay: true,
    };
  }

  return { servers: PUBLIC_STUN, relay: false };
}

/**
 * The network check on the iPhone: the server that the check's page talks to (`network-server.js`), and what came of it.
 * The page is in the iPhone app by then, which is opened while this runs (`.github/workflows/ios.yml`).
 *
 *     node tests/smoke/network-phone.js
 */
import { networkOutcome, startNetworkServer } from './network-server.js';

/** Where the page looks for its server when its host names none (`network-page.ts`). */
const PORT = 47331;

const server = await startNetworkServer(PORT);
const { passed, words } = await networkOutcome(server.origin, 90, true);
console.log(words);
process.exit(passed ? 0 : 1);

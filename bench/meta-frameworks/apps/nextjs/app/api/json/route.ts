import { PAYLOAD } from '../../work';

// Answered for each request, as every other app does it, and not once at build time.
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json(PAYLOAD);
}

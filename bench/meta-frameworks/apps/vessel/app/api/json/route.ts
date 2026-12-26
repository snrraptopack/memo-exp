import { PAYLOAD } from '../../../lib/work.server';

export function GET() {
  return Response.json(PAYLOAD);
}

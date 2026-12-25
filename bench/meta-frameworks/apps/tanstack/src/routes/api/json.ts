import { createFileRoute } from '@tanstack/react-router';
import { PAYLOAD } from '../../work';

export const Route = createFileRoute('/api/json')({
  server: { handlers: { GET: () => Response.json(PAYLOAD) } },
});

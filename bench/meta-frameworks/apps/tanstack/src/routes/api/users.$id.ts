import { createFileRoute } from '@tanstack/react-router';
import { userOf } from '../../work';

export const Route = createFileRoute('/api/users/$id')({
  server: { handlers: { GET: ({ params }) => Response.json(userOf(params.id)) } },
});

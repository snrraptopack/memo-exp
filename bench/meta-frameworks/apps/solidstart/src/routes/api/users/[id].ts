import type { APIEvent } from '@solidjs/start/server';
import { userOf } from '../../../work';

export const GET = ({ params }: APIEvent) => Response.json(userOf(params.id!));

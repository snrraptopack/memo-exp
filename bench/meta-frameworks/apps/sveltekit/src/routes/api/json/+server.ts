import { json } from '@sveltejs/kit';
import { PAYLOAD } from '../../../work';

export const GET = () => json(PAYLOAD);

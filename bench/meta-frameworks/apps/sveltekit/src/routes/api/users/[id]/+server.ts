import { json } from '@sveltejs/kit';
import { userOf } from '../../../../work';

export const GET = ({ params }: { params: { id: string } }) => json(userOf(params.id));

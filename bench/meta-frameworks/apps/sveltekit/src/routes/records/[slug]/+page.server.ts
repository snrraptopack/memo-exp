import { recordOf } from '../../../work';

export const load = ({ params }: { params: { slug: string } }) => ({ record: recordOf(params.slug) });

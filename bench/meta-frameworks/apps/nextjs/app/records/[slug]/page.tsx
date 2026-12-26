import { connection } from 'next/server';
import { recordOf } from '../../work';
import { Record } from './record';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  await connection();
  return <Record record={recordOf((await params).slug)} />;
}

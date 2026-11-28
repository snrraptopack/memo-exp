import type {} from '@auwla/compiler/jsx';
import { App } from './App.auwla';

/** A `.tsx` page beside `.auwla` components, checked by the same TypeScript 7 project (FINALIZE N4). */
export function Page() {
  return <main><App title="Board" /></main>;
}

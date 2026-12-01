import Guide, { headings, limit } from './Guide.auwla.md';
import { headings as emptyHeadings } from './NoHeading.auwla.md';

const amount: number = limit;
export const firstHeading: string | undefined = headings[0]?.id;
export const optionalHeading: string | undefined = emptyHeadings[0]?.id;
export const page = <main data-limit={amount}><Guide /></main>;

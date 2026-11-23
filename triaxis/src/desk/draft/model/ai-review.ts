import type { SignalCheck } from './signal-review';

export const aiPlatforms = ['ChatGPT', 'Gemini', 'Claude', 'Other'] as const;

export const aiQuestions = [
  { field: 'aiStop', label: 'Stop placement' },
  { field: 'aiTrend', label: 'Trend alignment' },
  { field: 'aiNews', label: 'News window' },
] as const;

export const aiAnswers = [
  { value: 'pass', label: 'Pass' },
  { value: 'fail', label: 'Fail' },
  { value: 'unsure', label: 'Not sure' },
] as const;

export type AiQuestion = (typeof aiQuestions)[number]['field'];
export type AiReviewFields = Record<'aiPlatform' | AiQuestion, string>;

export const emptyAiReview: AiReviewFields = {
  aiPlatform: '',
  aiStop: '',
  aiTrend: '',
  aiNews: '',
};

export function validAiReview(fields: AiReviewFields): boolean {
  return (!fields.aiPlatform || aiPlatforms.some(platform => platform === fields.aiPlatform))
    && aiQuestions.every(({ field }) => !fields[field] || aiAnswers.some(answer => answer.value === fields[field]));
}

export function aiChecks(fields: AiReviewFields): SignalCheck[] {
  return aiQuestions.map(({ field, label }) => {
    const answer = fields[field];
    if (answer === 'fail') {
      return { label, status: 'fail', detail: `The AI review failed the ${label.toLowerCase()} check.` };
    }
    if (answer === 'pass' && fields.aiPlatform) {
      return { label, status: 'pass', detail: `Passed in the analyst's ${fields.aiPlatform} review.` };
    }
    if (answer === 'unsure') {
      return { label, status: 'pending', detail: `Resolve ${label.toLowerCase()} with a new review before posting.` };
    }
    return { label, status: 'pending', detail: `Record the AI platform and its answer for ${label.toLowerCase()}.` };
  });
}

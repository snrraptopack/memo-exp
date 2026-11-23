import { isAxis } from '../../desk/draft/model/signal-fields';
import { findPlan } from '../plans';

/** Only values understood by checkout are carried through sign-in and sign-up. */
export function checkoutQuery(query: Pick<URLSearchParams, 'get'>): Record<string, string> {
  const selection: Record<string, string> = {};
  const plan = query.get('plan');
  const axis = query.get('axis');

  if (plan && findPlan(plan)) {
    selection.plan = plan;
  }
  if (axis && isAxis(axis)) {
    selection.axis = axis;
  }
  return selection;
}

export function checkoutUrl(path: '/sign-in' | '/subscribe', query: Record<string, string>): string {
  const search = new URLSearchParams(query).toString();
  return search ? `${path}?${search}` : path;
}

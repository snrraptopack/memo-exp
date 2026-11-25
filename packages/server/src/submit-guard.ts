/**
 * A server-rendered form whose submit handler the browser has yet to attach. Submitted before
 * then, the browser would send the form itself: a POST no route answers, or a GET that puts what
 * was typed in the URL. Such a form is sent with `method="dialog"`, which outside a dialog submits
 * nothing, so people can fill it in meanwhile. Adoption gives the form its own method back
 * (`fitTemplate` and `emptied`, `runtime/src/adoption.ts`) as it attaches the handler: the browser
 * needs no code for it. A form with an `action` is meant to work on its own, and is left alone.
 */
const submitForms = new WeakSet<object>();

export function noteSubmitListener(form: object): void {
  submitForms.add(form);
}

export function awaitsSubmitListener(form: Pick<Element, 'hasAttribute'>): boolean {
  return submitForms.has(form) && !form.hasAttribute('action');
}

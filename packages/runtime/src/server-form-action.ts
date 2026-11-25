/** A form whose `action` is a server function: an HTML form the server can answer without JavaScript. */
import { unnumbered } from './adoption';
import { formActionField, formActionHook, formInstanceField, nativeFormTarget } from './form-target';
import { getActiveEnvironment } from './kernel';
import { setAttributeValue } from './setters';

/** What undoes the action an element was given. */
const bindings = new WeakMap<Element, () => void>();

/** The compiler's site for a dynamic `action`. */
export function setFormAction(element: Element, value: unknown): void {
  if (!setNativeFormAction(element, value)) setAttributeValue(element, 'action', value);
}

/** The tag of a literal `<form {...props}>`, whose props can hold an action. */
export function formTag(): 'form' {
  formActionHook.set = setNativeFormAction;
  return 'form';
}

/** Keeps a real form action available before the component's handlers run. */
function setNativeFormAction(element: Element, value: unknown): boolean {
  if (element.tagName.toLowerCase() !== 'form' || element.namespaceURI !== 'http://www.w3.org/1999/xhtml') return false;
  const target = nativeFormTarget(value);
  bindings.get(element)?.();
  bindings.delete(element);
  if (target === undefined) return false;

  const environment = getActiveEnvironment();
  const document = unnumbered(environment.document);
  const hidden = (name: string, field: string): Element => {
    const input = document.createElement('input');
    input.setAttribute('type', 'hidden');
    input.setAttribute('data-mmd-form-field', '');
    input.setAttribute('name', name);
    input.setAttribute('value', field);
    element.appendChild(input);
    return input;
  };

  // Submitting to the current document keeps its route and query intact
  // when the server redisplays validation errors.
  const method = element.getAttribute('method');
  element.setAttribute('action', '');
  element.setAttribute('method', 'post');
  const inputs = [hidden(formActionField, target.path)];
  if (target.instance !== undefined) {
    inputs.push(hidden(formInstanceField, String(target.instance)));
  }

  const submit = target.submit === undefined ? undefined : (event: Event) => {
    const submission = event as SubmitEvent;
    const override = submission.submitter;
    const windowTarget = element.getAttribute('target');
    if (submission.defaultPrevented ||
      (windowTarget && windowTarget.toLowerCase() !== '_self') ||
      (override && ['formaction', 'formmethod', 'formtarget', 'formenctype'].some(name => override.hasAttribute(name)))) return;
    target.submit!(submission);
  };
  if (submit && !environment.mode.startsWith('server-')) element.addEventListener('submit', submit);

  bindings.set(element, () => {
    for (const input of inputs) if (input.parentNode === element) element.removeChild(input);
    if (submit && !environment.mode.startsWith('server-')) element.removeEventListener('submit', submit);
    if (method === null) element.removeAttribute('method');
    else element.setAttribute('method', method);
  });
  return true;
}

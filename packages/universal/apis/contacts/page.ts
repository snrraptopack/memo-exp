/**
 * `navigator.contacts` on a phone: the person chooses someone in the phone's own list, and the app gets only that one. So it
 * needs no permission, and never sees the others.
 *
 * Android gives a name with a number, or a name with an email address. Asked for both, the person chooses a number.
 *
 * https://developer.mozilla.org/en-US/docs/Web/API/Contact_Picker_API
 */
import { callHost } from '../../lynx/host/host-calls';

type Property = 'name' | 'tel' | 'email';

/** What Android's list gives of someone. */
const PROPERTIES: readonly Property[] = ['name', 'tel', 'email'];

/** Whom the host says was chosen, with a text for each that it was asked for. */
type Chosen = Partial<Record<Property, string>>;

export function installContacts(navigator: Record<string, unknown>): void {
  /** Whether the list is open. The web allows one at a time. */
  let isOpen = false;

  navigator.contacts = {
    async getProperties(): Promise<Property[]> {
      return [...PROPERTIES];
    },

    /** Those chosen: one, or none when the person went back. Each has a list for each of `properties`. */
    async select(properties: readonly string[], _options?: { readonly multiple?: boolean }): Promise<Partial<Record<Property, string[]>>[]> {
      const unknown = properties.find((property) => !(PROPERTIES as readonly string[]).includes(property));
      if (properties.length === 0 || unknown !== undefined) {
        throw new TypeError(`auwla: navigator.contacts.select takes any of ${PROPERTIES.join(', ')}${unknown === undefined ? '' : `, not "${unknown}"`}.`);
      }
      if (isOpen) {
        throw new DOMException('the list of contacts is open already.', 'InvalidStateError');
      }

      isOpen = true;
      try {
        const by = properties.includes('tel') ? 'tel' : properties.includes('email') ? 'email' : 'name';
        const chosen = await callHost('contacts', 'select', by) as Chosen | null;
        return chosen === null
          ? []
          : [Object.fromEntries((properties as readonly Property[]).map((property) => [property, chosen[property] ? [chosen[property]] : []]))];
      } finally {
        isOpen = false;
      }
    },
  };
}

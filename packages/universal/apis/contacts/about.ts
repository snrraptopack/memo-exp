import type { NativeApi } from '../api.ts';

export const contacts: NativeApi = {
  name: 'contacts',
  title: 'navigator.contacts',
  usedAs: { members: ['contacts'] },
  install: 'installContacts',
  javaClass: 'ContactsApi',
  swiftClass: 'ContactsApi',
  // The person chooses in the phone's own list, and the app gets only that one.
  permissions: [],
};

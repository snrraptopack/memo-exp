/** The PC's language and time zone, which a page gets as it starts and never asks for (`desktop/host-calls.js`). */
import { localeData } from './locale-data.js';

export const state = () => {
  const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions();
  return { languages: localeData([locale]), timeZone };
};

export const methods = {};

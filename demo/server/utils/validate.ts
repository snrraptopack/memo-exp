import { StandardSchemaV1 } from "@auwla/data";

export const noteInput: StandardSchemaV1<{ text: string }> = {
  '~standard': {
    version: 1,
    vendor: 'notes',
    validate(fields) {
      if (typeof fields === 'object' && fields !== null &&
          'text' in fields && typeof fields.text === 'string') {
        const text = fields.text.trim();
        if (text) return { value: { text } };
      }

      return { issues: [{ path: ['text'], message: 'Write a note first.' }] };
    },
  },
};

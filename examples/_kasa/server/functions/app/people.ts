import { error } from '@auwla/server';
import { z } from 'zod';
import { define } from '../../define';
import { uploadProblem } from '../../helpers/uploads';
import { AVATAR_COLORS, MAX_ABOUT_LENGTH, MAX_NAME_LENGTH, cleanLine } from '../../../shared/chat';

/** Everyone on Kasa except the signed-in person, by name. */
export const getPeople = define.function({
  async get({ state, services }) {
    return services.kasa.people(state.session!.userId);
  },

  live: () => ['people'],
});

export const updateProfile = define.function({
  input: z.object({
    name: z.string().transform(cleanLine).pipe(
      z.string().min(1, 'Your name can’t be empty.').max(MAX_NAME_LENGTH, `Keep your name under ${MAX_NAME_LENGTH} characters.`),
    ),
    about: z.string().transform(cleanLine).pipe(z.string().max(MAX_ABOUT_LENGTH, `Keep your about under ${MAX_ABOUT_LENGTH} characters.`)),
    color: z.enum(AVATAR_COLORS),
  }),

  async post({ state, services }, fields) {
    await services.kasa.updateProfile(state.session!.userId, fields);
    // A name or colour shows in every chat the person is in.
    define.invalidate(['people']);
    define.invalidate(['inbox']);
    define.invalidate(['chat']);
    define.invalidate(['stories']);
    return { ok: true };
  },
});

/**
 * Stores a photo or a voice note in R2 and returns its key, to send in a message, a story or as
 * an avatar. The browser passes the File or Blob straight in (voice notes, paste, drag-and-drop).
 */
export const uploadMedia = define.function({
  async post({ state, services }, file: File) {
    if (!(file instanceof Blob)) {
      return error({ message: 'Choose a file to upload.' }, { status: 422 });
    }
    const problem = uploadProblem(file as File);
    if (problem !== null) {
      return error({ message: problem }, { status: 415 });
    }
    const key = await services.kasa.putFile(state.session!.userId, file as File);
    return { key };
  },
});

/** Sets the signed-in person's photo from an uploaded key, or removes it with `null`. */
export const setAvatar = define.function({
  async post({ state, services }, key: string | null) {
    if (key !== null && !/^[a-z0-9]{20}\.(jpg|png|webp|gif)$/.test(key)) {
      return error({ message: 'Upload a photo first.' }, { status: 422 });
    }
    await services.kasa.setAvatar(state.session!.userId, key);
    define.invalidate(['people']);
    define.invalidate(['inbox']);
    define.invalidate(['chat']);
    define.invalidate(['stories']);
    return { ok: true };
  },
});

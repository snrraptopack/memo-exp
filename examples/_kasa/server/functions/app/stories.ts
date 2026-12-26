import { error } from '@auwla/server';
import { z } from 'zod';
import { define } from '../../define';
import { announceChat } from '../../helpers/announce';
import { MAX_ABOUT_LENGTH, STORY_BACKGROUNDS } from '../../../shared/chat';

/** Stories from the last 24 hours. The scheduled check drops expired ones while someone watches. */
export const getStories = define.function({
  async get({ state, services }) {
    return services.kasa.stories(state.session!.userId);
  },

  live: () => ['stories'],
  refresh: '5m',
});

export const postStory = define.function({
  input: z.object({
    kind: z.enum(['text', 'image']),
    text: z.string().max(MAX_ABOUT_LENGTH * 2),
    background: z.enum(STORY_BACKGROUNDS),
    media: z.string().regex(/^[a-z0-9]{20}\.(jpg|png|webp|gif)$/).nullable(),
  }),

  async post({ state, services }, story) {
    const text = story.text.trim();
    if (story.kind === 'text' && text === '') {
      return error({ message: 'Write something for your story.' }, { status: 422 });
    }
    if (story.kind === 'image' && story.media === null) {
      return error({ message: 'Pick a photo for your story.' }, { status: 422 });
    }
    const id = await services.kasa.addStory({
      userId: state.session!.userId,
      kind: story.kind,
      text,
      background: story.background,
      media: story.kind === 'image' ? story.media : null,
    });
    return { id };
  },

  updates: () => ['stories'],
});

export const viewStory = define.function({
  async post({ state, services }, storyId: string) {
    const story = await services.kasa.story(storyId);
    const me = state.session!.userId;
    if (story === null || story.user_id === me) {
      return { counted: false };
    }
    const counted = await services.kasa.viewStory(storyId, me);
    if (counted) {
      define.invalidate(['stories']);
    }
    return { counted };
  },
});

export const deleteStory = define.function({
  async delete({ state, services }, storyId: string) {
    const story = await services.kasa.story(storyId);
    if (story === null || story.user_id !== state.session!.userId) {
      return error({ message: 'You can only delete your own stories.' }, { status: 403 });
    }
    await services.kasa.deleteStory(storyId);
    return { ok: true };
  },

  updates: () => ['stories'],
});

/** Likes or unlikes someone's story. The owner sees who liked it. */
export const likeStory = define.function({
  async post({ state, services }, storyId: string) {
    const story = await services.kasa.story(storyId);
    if (story === null) {
      return error({ message: 'This status has expired.' }, { status: 404 });
    }
    const liked = await services.kasa.toggleStoryLike(storyId, state.session!.userId);
    return { liked };
  },

  updates: () => ['stories'],
});

/** Replies to a story privately: a message in the direct chat, with the story attached. */
export const replyToStory = define.function({
  async post({ state, services }, storyId: string, text: string) {
    const me = state.session!.userId;
    const story = await services.kasa.story(storyId);
    const reply = typeof text === 'string' ? text.trim() : '';
    if (story === null) {
      return error({ message: 'This status has expired.' }, { status: 404 });
    }
    if (reply === '' || reply.length > 1000) {
      return error({ message: 'Write a reply first.' }, { status: 422 });
    }
    if (story.user_id === me) {
      return error({ message: 'You can’t reply to your own status.' }, { status: 422 });
    }
    const chatId = await services.kasa.openDirect(me, story.user_id);
    await services.kasa.addMessage({
      chatId,
      senderId: me,
      kind: 'text',
      text: reply,
      meta: {
        story: {
          id: story.id,
          ownerId: story.user_id,
          kind: story.kind,
          text: story.text,
          background: story.background,
          media: story.media,
        },
      },
    });
    await announceChat(services.kasa, chatId);
    return { chatId };
  },
});

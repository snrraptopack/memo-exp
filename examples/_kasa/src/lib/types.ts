import type { getCalls, getChat, getInbox, getMe, getPeople, getStories } from '#server-functions';

// Shapes of what server functions return, named for the components that pass them around.

export type Me = NonNullable<ReturnType<typeof getMe>>;
export type InboxItem = ReturnType<typeof getInbox>[number];
export type Chat = ReturnType<typeof getChat>;
export type Message = Chat['messages'][number];
export type Member = Chat['members'][number];
export type Person = ReturnType<typeof getPeople>[number];
export type StoryGroup = ReturnType<typeof getStories>[number];
export type Story = StoryGroup['items'][number];
export type CallLog = ReturnType<typeof getCalls>['history'][number];

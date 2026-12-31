/** What the benchmark's app shows. The server makes it up, the same each time. */
export type Message = {
  id: string;
  mine: boolean;
  name: string;
  text: string;
  at: number;
  /** A picture, with its size, so that its room is kept until it is there. */
  photo?: { url: string; width: number; height: number };
  /** What it answers. */
  reply?: { name: string; text: string };
  /** The heights of a voice message's bars, from 0 to 1. */
  voice?: { seconds: number; bars: number[] };
  link?: { title: string; about: string; site: string };
  reactions?: { sign: string; count: number }[];
};

export type Thread = { id: string; title: string; messages: Message[] };

export type ChatRow = { id: string; title: string; last: string; at: number; unread: number; photo: string };

export type Post = { id: string; name: string; face: string; at: number; text: string; photo?: string; likes: number; answers: number };

export type Person = { id: string; name: string; phone: string; letter: string };

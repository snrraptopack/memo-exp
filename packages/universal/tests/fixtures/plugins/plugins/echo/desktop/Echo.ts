import { Plugin } from '@auwla/universal/desktop';

export class Echo extends Plugin {
  static override fromPage = ['say', 'add', 'later', 'fail'];

  private timer: ReturnType<typeof setInterval> | undefined;
  private count = 0;

  say(text: string, more: { deep: unknown[] }) {
    return `${text} ${JSON.stringify(more)}`;
  }

  add(a: number, b: number) {
    return a + b;
  }

  async later() {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return 'later';
  }

  fail() {
    throw new Error('it fails');
  }

  hidden() {}

  override onListening() {
    this.timer = setInterval(() => this.emit('tick', ++this.count), 50);
  }

  override onStoppedListening() {
    clearInterval(this.timer);
  }

  override onDestroy() {
    clearInterval(this.timer);
  }
}

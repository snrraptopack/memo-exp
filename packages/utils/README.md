# @auwla/utils

Optional helpers for [Auwla](https://auwla.dev) apps.

**`optimistic`** changes the page right away, and undoes the change if the request fails:

```ts
import { optimistic } from '@auwla/utils';

const vote = optimistic({
  action: (story: Story) => saveVote(story.id),
  apply(story) {
    story.votes++;
    return () => { story.votes--; };
  },
});
```

**`pending`, `refreshing`, `streaming`, `status` and `error`** read how a request is doing:

```auwla
<button disabled={pending(stories)}>"Continue"</button>
```

- [Utils reference](https://auwla.dev/docs/reference/utils)
- [Optimistic updates](https://auwla.dev/docs/data#optimistic-updates)

# @auwla/data

Loading and sending data in [Auwla](https://auwla.dev) apps.

```auwla
import { $fetch, Group } from '@auwla/data';

interface Story { id: number; title: string; votes: number }

export function Stories() {
  const stories = $fetch<Story[]>('/api/stories');

  return (
    <Group
      pending={() => <p>"Loading…"</p>}
      error={({ error, retry }) => <button @click=retry>"{error.message}. Try again"</button>}
    >
      <ul>
        for (const story of stories) {
          <li key={story.id}>"{story.title} ({story.votes})"</li>
        }
      </ul>
    </Group>
  );
}
```

`$fetch` gives you the value, not a promise. The parts of the page that read it wait until it is there, and `Group`
says what shows meanwhile, or when it fails.

| | |
| --- | --- |
| `$fetch(url, options?)` | Loads data. A schema from Zod, Valibot or ArkType can check it |
| `$read(promise)` | The value of any promise, in the same way |
| `$track(value)` | How a request is doing: `pending`, `refreshing`, `error`, `refresh()`, `abort()` |
| `$forms(send)` | A form's sending, its errors and its state |
| `Group` | What shows while its content loads or fails |

- [Data](https://auwla.dev/docs/data)
- [Data reference](https://auwla.dev/docs/reference/data)

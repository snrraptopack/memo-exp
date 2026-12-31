# How smooth a native app is

A messaging app on a real Android phone: a list of 300 chats, chats of 20, 200 and 2,000 messages (only text, or with photos, voice messages,
replies and links), a feed of 1,000 posts and 5,000 contacts. The runner opens it, opens each page twice, goes back, scrolls the lists fast
and sends messages.

```sh
bun run build                                          # the packages, once
bun bench/native/run.ts --save before                  # build, install, measure, keep the numbers
bun bench/native/run.ts --against before               # after a change: each number beside the old one
bun bench/native/run.ts --no-build --only film --page mixed-200
```

It needs a phone with USB debugging and the Android tools (`auwla android` gets them). It opens its app over whatever is on the phone, so it
does not begin while somebody has used the phone in the last 90 seconds, and it stops when another app comes to the front.

## What the numbers are

A small square in the corner of the app turns all the time, so a new picture is due at every tick of the screen. The phone's compositor says
when each one was shown (`dumpsys SurfaceFlinger --latency`). A gap between two is a moment in which everything stood still, whatever the
reason.

| | |
| --- | --- |
| Answer | From the press until the screen moved on |
| Longest stop | The longest gap |
| Stood still in all | All gaps longer than 25 ms, together |
| Late frames | The share of pictures that came more than 25 ms after the one before |
| Whole after | From the press until the page looked as it stays (`film`) |
| Blank for | How long a page without anything on it was shown (`film`) |

`film` is there because an app that never stops may still open a blank page: the first version of this bench did not see that. It keeps the
pictures at every tenth of a second side by side in `results/`. Look at them after each change to lists, scrolling or page changes.

The server answers after 120 ms, as one that is not next door. So a page that is opened for the first time cannot be whole before that.

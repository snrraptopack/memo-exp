# Ride

An app for an e-bike: slide to unlock it, see the day's kilometers, choose how much the motor helps, find it on a map. It is written
as a web page, with [native.config.ts](native.config.ts) beside it for the desktop and Android.

It leans on [event modifiers](../../docs-next/event-modifiers.md) and on
[`bind`](../../docs-next/event-modifiers.md#combining-with-bind), which keeps a field and a value the same:

| What it does | How | File |
| --- | --- | --- |
| Slide the knob to unlock | `@pointerdown.left`, `@pointermove.if(held)` | [Unlock.auwla](src/parts/Unlock.auwla) |
| Unlock with the keyboard | `@keydown.right.prevent`, `@keydown.enter.prevent` | [Unlock.auwla](src/parts/Unlock.auwla) |
| Close the news with a press beside it, or with Escape | `@click.outside`, `@keydown.esc` | [News.auwla](src/parts/News.auwla) |
| Choose one of three ways to ride | radio buttons with `bind={bike.mode}` | [Modes.auwla](src/parts/Modes.auwla) |
| Set how much the motor helps, on two pages at once | sliders with `bind={bike.assist}` | [Controls.auwla](src/parts/Controls.auwla), [BikePage.auwla](src/pages/BikePage.auwla) |
| Name the bike, once the typing pauses | `bind=name`, `@input.debounce(350)` | [BikePage.auwla](src/pages/BikePage.auwla) |
| Search, and go to the first place with Enter | `@keydown.enter.if(found.length > 0)` | [MapPage.auwla](src/pages/MapPage.auwla) |
| Ring the bike, not more than once in a while | `@click.cooldown(1500).flag("ringing")` | [MapPage.auwla](src/pages/MapPage.auwla) |
| Ride: the bike turns until its rider sees the bars, and the page changes as they stand still | two `@keyframes` with `rotateY`, `navigate("/ride")` | [Hero.auwla](src/parts/Hero.auwla), [Handlebars.auwla](src/parts/Handlebars.auwla) |
| The ride itself: it begins as the page opens and stops as it closes | `setInterval`, `$cleanup` | [RidePage.auwla](src/pages/RidePage.auwla) |
| Go from tab to tab as on an iPhone, to the side that the tab is on | `<Transition look="push" types=way>` | [App.auwla](src/App.auwla) |
| A light tap under the finger | `.felt`, a modifier of the app's own | [felt.ts](src/felt.ts) |

What all pages share is one object, [bike.ts](src/bike.ts). The app keeps it, so the bike is as you left it the next time.
The ride that goes on is in [ride.ts](src/ride.ts). There is no bike here, so it makes up the speed and the way.

```powershell
auwla dev        # in the browser
auwla desktop    # in a window of its own
auwla android    # on the phone
```

The glass behind the tab bar is blurred in a browser and on a phone, and [clear on the desktop](../../verse/writing/styling.md#blur-what-is-behind).

# @auwla/events

Event modifiers for [Auwla](https://auwla.dev): debounce, press outside, hold, and more, written on the event.

```auwla
<form @submit.prevent=save>
  <input @input.debounce(300)={search($event.currentTarget.value)} @keydown.escape=clear />
</form>
<div @click.outside={open = false}>"Menu"</div>
```

In `.auwla` files you don't import anything: a modifier that needs code from this package brings only its own. Simple
ones, such as `.prevent` and `.enter`, need none. Timers and listeners end with the element.

| | |
| --- | --- |
| Time | `.debounce(ms)`, `.throttle(ms)`, `.cooldown(ms)`, `.delay(ms)`, `.once` |
| Where | `.outside`, `.self`, `.sel(selector)`, `.closest(selector)` |
| Keys | `.enter`, `.escape`, `.ctrl`, `.shift`, `.mod`, `.key(name)` and others |
| The event | `.prevent`, `.stop`, `.capture`, `.passive` |
| Doing something | `.flag(…)`, `.emit(name)`, `.log` |

They run from left to right. A function of your own works as a modifier too.

The same modifiers can be used from plain TypeScript, with `on(element, …)` and `pipe(…)`.

- [Event modifiers](https://auwla.dev/docs/event-modifiers)
- [Events](https://auwla.dev/docs/events)

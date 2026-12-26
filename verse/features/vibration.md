# Buzz

```ts
navigator.vibrate?.(12);
```

Keep it short. 10 to 20 is a light tap, 100 is already strong. A list buzzes and
pauses in turn: `[100, 50, 100]`.

The `?.` is for devices that can't, such as a PC.

## When to buzz

Buzz where a finger can't see what it did: when something is picked up, or when letting go now would do something. In a drag, do it once
as the line is crossed, and not at every move:

```ts
onMove: ({ dx }) => {
  const isFar = Math.abs(dx) > 110;
  if (isFar && !isReady) {
    navigator.vibrate?.(12);
  }
  isReady = isFar;
},
```

[Dabi](../../examples/_dabi/src/motion/buzz.ts) has one for each thing that happens: a tap, done, not possible, all done.

## Nothing buzzes?

- **Look at the phone's settings.** A person can turn off the vibration for touches, and Android then leaves out short buzzes. Your code can't
  see that, so never let a buzz be the only sign of something.
- `vibrate` gives `true` in that case too.
- An emulator has nothing to feel. `adb shell dumpsys vibrator_manager` lists each buzz that an app asked for.

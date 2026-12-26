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

- **Look at the phone's settings.** Under "Vibration & haptics" a person can turn off all vibration, or only that for touches, which short
  buzzes count as. Your code can't see either, and `vibrate` still gives `true`. So never let a buzz be the only sign of something.
- **Ask the phone.** `adb shell dumpsys vibrator_manager` lists each buzz that an app asked for. `ignored_for_settings` means that your app is
  right, and the phone has it turned off. On an emulator, where there is nothing to feel, `finished` says that it works.

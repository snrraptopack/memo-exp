# Buzz

```ts
navigator.vibrate?.(12);
```

Keep it short. 10 to 20 is a light tap, 100 is already strong. A list buzzes and
pauses in turn: `[100, 50, 100]`.

The `?.` is for devices that can't, such as a PC.

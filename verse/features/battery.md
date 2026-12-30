# The battery

```ts
if ('getBattery' in navigator) {
  const battery = await navigator.getBattery();
  const isLow = battery.level < 0.15 && !battery.charging;
}
```

| | |
| --- | --- |
| `level` | how full it is, from `0` to `1` |
| `charging` | whether it is plugged in and charging |
| `chargingTime` | seconds until it is full, or `Infinity` when the phone doesn't know |
| `dischargingTime` | always `Infinity` on a phone: Android tells no app |

It is one object that changes by itself. Listen to `levelchange` and `chargingchange` to follow it:

```ts
$effect(() => {
  let battery: BatteryManager | undefined;
  const look = () => { level = battery!.level; };

  void navigator.getBattery?.().then((found) => {
    battery = found;
    look();
    battery.addEventListener('levelchange', look);
  });
  return () => battery?.removeEventListener('levelchange', look);
});
```

It needs no permission. Among browsers only Chrome and its relatives have it, and a PC's app doesn't.

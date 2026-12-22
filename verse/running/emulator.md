# On an Android phone on your PC

Google's emulator is an Android phone in a window. You don't need Android Studio.

A real phone tells you more: how scrolling feels, the fingerprint lock, the camera. Use the emulator when there
is no phone at hand, or to see another size of screen.

You need Google's Android tools first. [`auwla android`](./android.md) installs them the first time you run it.
These commands are for PowerShell on Windows, with the tools in their usual folder.

## Can your PC run it?

```powershell
$sdk = "$env:LOCALAPPDATA\Android\Sdk"
& "$sdk\cmdline-tools\latest\bin\sdkmanager.bat" "emulator"
& "$sdk\emulator\emulator.exe" -accel-check
```

`WHPX … is installed and usable` means yes. Anything else means that Windows Hypervisor Platform is off. The
emulator would then be very slow, and turning it on usually takes administrator rights.

## Make a phone, once

```powershell
$android = (Get-ChildItem "$sdk\cmdline-tools" -Recurse -Filter "android.*" | Where-Object { $_.Extension -in ".exe", ".bat", ".cmd" } | Select-Object -First 1).FullName
& $android emulator create
```

It is called `medium_phone`. If it misses a system image, install one and make the phone again:

```powershell
& $android sdk install system-images/android-36/google_apis/x86_64
```

Write its name with `/`. Windows cuts one written with `;` into pieces.

## Use it

```powershell
& $android emulator start medium_phone
```

Then run `auwla android`, as for a phone on a cable, or `auwla android --watch` to [see each change as you save
it](./android.md#see-each-change-as-you-save-it). Unplug your own phone first: with both there, the app goes
to only one of them.

An emulator runs the app you develop with, and not [a release](./publishing.md), which holds the libraries for
phones only.

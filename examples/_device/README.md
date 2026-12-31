# Device

One row for each thing that a page can ask a phone for: press it, and it says what came of it. It is there to try the native
APIs on a phone, by hand or by the steps of `packages/universal/ios/steps/_device.txt`. "Paint" has a canvas do everything it can,
and reads it back. "Looks" has what the phone draws with elements of its own: a blurred backdrop, repeated backgrounds, a page in
the page, a film, pull to refresh, and a pad that a finger draws on without moving the page.

    bun run android

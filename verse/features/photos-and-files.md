# Photos and files

Let people pick files, or take a photo.

```auwla
import { pickFiles, takePhoto } from '@auwla/universal/files';
import { savePicture } from '#server-functions/pictures';

export function PictureButton() {
  let shown = '';

  async function choose() {
    const [picture] = await pickFiles({ accept: 'image/*', maxSize: 1600 });
    if (picture === undefined) {
      return; // They changed their mind.
    }
    shown = URL.createObjectURL(picture);
    await savePicture(picture);
  }

  return (
    <View>
      <View class="button" onClick=choose>
        <Text>"Add a picture"</Text>
      </View>
      if (shown !== '') {
        <Image class="picture" src=shown alt="" />
      }
    </View>
  );
}
```

- `pickFiles` gives a list, and an empty one when the person picks nothing. With `multiple: true` they can
  pick several. `takePhoto` gives one photo, or `null`.
- Each is the web's own `File`, so you can pass it to a server function.
- **Give a `maxSize` for pictures.** It is the longest side in pixels. A phone's photo is often 5 MB or
  more; at 1600 it is a few hundred KB. `takePhoto` uses 2048 unless you say otherwise. The desktop app
  leaves pictures at their own size.
- Or make a picture smaller yourself, as on the web: `createImageBitmap(file)`, then `drawImage` on an
  `OffscreenCanvas` and `convertToBlob`. That is all a canvas does here. On the desktop it takes one picture,
  over the whole canvas.
- **The file stays with the phone.** Sending it to a server function, or showing it with `URL.createObjectURL`,
  is quick at any size. Reading it in your own code (`file.text()`, `file.bytes()`) is slow for a large one.
- Files over 50 MB are refused.
- The phone asks for no permission: the app only sees what the person gave it.

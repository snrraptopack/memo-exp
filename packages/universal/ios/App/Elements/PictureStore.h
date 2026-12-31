#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

/** A picture ready to be drawn. Its `image` may have fewer pixels than the picture. */
@interface StoredPicture : NSObject
@property(nonatomic, readonly) CGImageRef image;
@property(nonatomic, readonly) CGSize size;
@end

/**
 * The pictures that a `<canvas>` can draw, by the names the page gives them (`elements/canvas/pictures.ts`): files that were
 * loaded (`apis/pictures/`), and what was on another canvas. It is `PictureStore.java` on Android.
 *
 * Of a file its bytes are kept, and its pixels only while the iPhone has the memory: they are read again when needed. Any
 * thread may call this.
 */
@interface PictureStore : NSObject

/** Keep the picture in `file`, and give it. Nil for what is no picture. It reads the file, which takes a while. */
+ (nullable StoredPicture *)keepFile:(NSData *)file name:(NSString *)name NS_SWIFT_NAME(keep(file:name:));

/** Keep these pixels, which nobody changes any more. */
+ (void)keepImage:(CGImageRef)image name:(NSString *)name NS_SWIFT_NAME(keep(image:name:));

+ (nullable StoredPicture *)pictureNamed:(NSString *)name NS_SWIFT_NAME(picture(named:));

+ (void)drop:(NSString *)name NS_SWIFT_NAME(drop(_:));

@end

NS_ASSUME_NONNULL_END

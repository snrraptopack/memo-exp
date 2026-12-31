#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

/** Gives the font of words on a canvas: its families are asked for as they are for any text of the page. */
typedef UIFont *_Nonnull (^CanvasFonts)(NSString *families, CGFloat size, int weight, BOOL isItalic);

/** Shows what is on a canvas. */
@protocol CanvasView <NSObject>
/** It is another picture now. Nil for a canvas without a size. */
- (void)show:(nullable CGImageRef)image;
@end

/**
 * What is on a `<canvas>`, as pixels, and what draws there: the iPhone's own Core Graphics. It is told what to draw by lines of
 * text, which `elements/canvas/phone-lines.ts` writes and describes. It is `CanvasPicture.java` on Android.
 */
@interface CanvasPicture : NSObject

- (instancetype)initWithFonts:(CanvasFonts)fonts;

/** Have `view` show this from now on, for as long as it is there. */
- (void)showIn:(id<CanvasView>)view;

- (void)draw:(NSString *)lines;

/** What is on it now, which does not change with it. Nil for a canvas without a size. The caller releases it. */
- (nullable CGImageRef)copyImage;

/** The pixels in this part, four bytes each: red, green, blue, alpha, as base64. Those beside the canvas are transparent. */
- (NSString *)pixelsAtX:(NSInteger)x y:(NSInteger)y width:(NSInteger)width height:(NSInteger)height;

/** All of it as a `data:` address. A type that the iPhone cannot write becomes a PNG, as in a browser. */
- (NSString *)addressOfType:(NSString *)type quality:(double)quality;

/** How large some words are: `width`, `ascent` and `descent`. */
+ (NSDictionary<NSString *, NSNumber *> *)sizeOf:(NSString *)text font:(UIFont *)font;

@end

NS_ASSUME_NONNULL_END

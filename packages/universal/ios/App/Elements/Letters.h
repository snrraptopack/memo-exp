#import <CoreText/CoreText.h>
#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

/**
 * Words that are drawn without an element of Lynx's: those on a `<canvas>`, and those in an `<svg>`. It is `Letters.java` on
 * Android. Their font comes from `Words`.
 */
@interface Letters : NSObject

/** One line of words in `font`, in the colour that is set where it is drawn. The caller releases it. */
+ (CTLineRef)createLineOf:(NSString *)text font:(UIFont *)font;

/** Whether the letters of `run` are pictures with colours of their own: emoji. */
+ (BOOL)hasOwnColors:(CTRunRef)run;

/** The outlines of the letters in `line`, moved by `place`. Emoji have none. The caller releases it. */
+ (CGPathRef)createOutlinesOf:(CTLineRef)line place:(CGAffineTransform)place;

/** How large some words are: `width`, `ascent` and `descent`. */
+ (NSDictionary<NSString *, NSNumber *> *)sizeOf:(NSString *)text font:(UIFont *)font;

/**
 * The same, and the words as one path for an `<svg>` (`path`), from 0, 0 on, on the line that they stand on. There is no `path`
 * if one of them is a picture, as an emoji is.
 */
+ (NSDictionary<NSString *, id> *)outlinesOf:(NSString *)text font:(UIFont *)font;

@end

NS_ASSUME_NONNULL_END

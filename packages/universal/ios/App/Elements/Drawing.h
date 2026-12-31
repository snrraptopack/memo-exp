#import <Lynx/LynxConfig.h>

NS_ASSUME_NONNULL_BEGIN

/**
 * An `<svg>` (`elements/svg/drawing.ts`), with the pictures in it: `<image href="/map.png">`.
 *
 * Lynx's own asks the app for each of these, by what an app gives it to load files with. Once there is such a thing, Lynx
 * loads every `<img>` by it too, and no longer by SDWebImage, which has the app's cookies (`../Network/MediaCookies.h`) and
 * keeps what it loaded. So only this element asks SDWebImage itself.
 */
@interface Drawing : NSObject

/** Have the pages of `config` take ours. */
+ (void)addTo:(LynxConfig *)config;

@end

NS_ASSUME_NONNULL_END

#import <Lynx/LynxConfig.h>

NS_ASSUME_NONNULL_BEGIN

/**
 * A box with `backdrop-filter: blur(…)` (`elements/blur/blur.ts`).
 *
 * Lynx's own `<blur-view>` leaves out the box's background, and adds a white veil of the iPhone's, so a dark bar that lets the
 * page shine through was a light one. On the web such a box blurs what is behind it and does nothing else.
 */
@interface Blur : NSObject

/** Have the pages of `config` take ours. */
+ (void)addTo:(LynxConfig *)config;

@end

NS_ASSUME_NONNULL_END

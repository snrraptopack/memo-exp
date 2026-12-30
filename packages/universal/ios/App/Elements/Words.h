#import <Lynx/LynxConfig.h>

NS_ASSUME_NONNULL_BEGIN

/**
 * What measures the words and chooses their font, for each of Lynx's elements with words. Ours differ in
 * `font-variation-settings`, `font-feature-settings` and `font-optical-sizing`.
 */
@interface Words : NSObject

/** Have the pages of `config` take ours. */
+ (void)addTo:(LynxConfig *)config;

@end

NS_ASSUME_NONNULL_END

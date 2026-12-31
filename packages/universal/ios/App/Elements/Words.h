#import <Lynx/LynxConfig.h>
#import <Lynx/LynxUIContext.h>

NS_ASSUME_NONNULL_BEGIN

/**
 * What measures the words and chooses their font, for each of Lynx's elements with words. Ours differ in
 * `font-variation-settings`, `font-feature-settings` and `font-optical-sizing`.
 */
@interface Words : NSObject

/** Have the pages of `config` take ours. */
+ (void)addTo:(LynxConfig *)config;

/** The font that words of `page` would have with these styles, for what is drawn without an element. `weight` is that of CSS. */
+ (UIFont *)fontIn:(NSString *)families size:(CGFloat)size weight:(int)weight isItalic:(BOOL)isItalic page:(nullable LynxUIContext *)page;

@end

NS_ASSUME_NONNULL_END

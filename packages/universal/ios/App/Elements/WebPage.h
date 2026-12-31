#import <Lynx/LynxConfig.h>

NS_ASSUME_NONNULL_BEGIN

/**
 * An `<iframe>` (`elements/webview/webview.ts`): Lynx's `<webview>`, as wide inside as it is on the page.
 *
 * The iPhone lays a web page that does not name its width out 980 pixels wide, and makes it smaller until it fits. In a
 * browser that is so for a page of its own, and never for one in an `<iframe>`. So words of 16 pixels were 6 high.
 */
@interface WebPage : NSObject

/** Have the pages of `config` take ours. */
+ (void)addTo:(LynxConfig *)config;

@end

NS_ASSUME_NONNULL_END

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/**
 * The app's cookies, for what is not fetched by the page itself: a picture (`<img>`), which Lynx has SDWebImage load. So a
 * photo that only a signed-in person may see shows, as in a browser. It is `MediaCookies.java` on Android.
 *
 * Each server gets its own cookies and no other's (`Cookies.swift`). What such an answer sets is not kept.
 */
@interface MediaCookies : NSObject

/** Have pictures ask `header` for the `Cookie` header of each request, if it has one. It is called on any thread. */
+ (void)askFor:(NSString *_Nullable (^)(NSURL *address))header NS_SWIFT_NAME(ask(for:));

@end

NS_ASSUME_NONNULL_END

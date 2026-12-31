#import <Lynx/LynxConfig.h>

// For Swift, which sees what this file does.
#import "PictureStore.h"

NS_ASSUME_NONNULL_BEGIN

/**
 * Lynx's own elements, put right where they differ from a browser. As `BoxBehaviors.java` and `TextBehaviors.java` do on
 * Android, each is a class made from Lynx's, which a page is given in its place.
 */
@interface Elements : NSObject

/** Have the pages of `config` take ours. */
+ (void)addTo:(LynxConfig *)config NS_SWIFT_NAME(add(to:));

@end

NS_ASSUME_NONNULL_END

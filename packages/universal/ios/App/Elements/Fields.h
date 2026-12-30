#import <Lynx/LynxConfig.h>

NS_ASSUME_NONNULL_BEGIN

/** The fields for text, `<input>` and `<textarea>`: Lynx's own, put right where they differ from a browser's. */
@interface Fields : NSObject

/** Have the pages of `config` take ours. */
+ (void)addTo:(LynxConfig *)config;

@end

NS_ASSUME_NONNULL_END

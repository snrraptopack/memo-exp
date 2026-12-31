#import <Lynx/LynxConfig.h>

NS_ASSUME_NONNULL_BEGIN

/** `<canvas>`, an element of Auwla's own: Lynx has none (`elements/canvas/canvas.ts`). It is `CanvasUI.java` on Android. */
@interface Canvas : NSObject

/** Have the pages of `config` take ours. */
+ (void)addTo:(LynxConfig *)config;

@end

NS_ASSUME_NONNULL_END

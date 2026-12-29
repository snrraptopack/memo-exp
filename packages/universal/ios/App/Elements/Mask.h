#import <Lynx/LynxCSSType.h>
#import <Lynx/LynxUI.h>

// ---- `mask-image: none` ---------------------------------------------------------------------
//
// Lynx 4.3.0 takes `none` for a mask with nothing in it. Nothing is seen through such a mask, so the element is gone with
// all that is in it. Ours have no mask then, as when the style was never there.

/** What Lynx calls for the style in each of its elements, and does not name in its headers. */
@interface LynxUI (MaskImage)
- (void)setMaskImage:(NSArray *)layers requestReset:(BOOL)requestReset;
@end

/** Whether any of a mask's layers is a picture or a gradient. Each layer is its kind, and what it is made of behind that. */
static inline BOOL HasMask(NSArray *layers) {
  for (id part in layers) {
    if (![part isKindOfClass:NSNumber.class] || [part unsignedIntegerValue] != LynxBackgroundImageNone) {
      return YES;
    }
  }
  return NO;
}

/** In the `@implementation` of an element made from Lynx's. */
#define MASK                                                                     \
  -(void)setMaskImage : (NSArray *)layers requestReset : (BOOL)requestReset {    \
    [super setMaskImage:layers requestReset:requestReset || !HasMask(layers)];   \
  }

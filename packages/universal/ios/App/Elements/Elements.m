#import "Elements.h"

#import <Lynx/LynxCSSType.h>
#import <Lynx/LynxTextShadowNode.h>
#import <Lynx/LynxUIScroller.h>
#import <Lynx/LynxUIText.h>
#import <Lynx/LynxUIView.h>

// ---- `mask-image: none` ---------------------------------------------------------------------
//
// Lynx 4.3.0 takes `none` for a mask with nothing in it. Nothing is seen through such a mask, so the element is gone with
// all that is in it. Ours have no mask then, as when the style was never there.

/** What Lynx calls for the style in each of its elements, and does not name in its headers. */
@interface LynxUI (MaskImage)
- (void)setMaskImage:(NSArray *)layers requestReset:(BOOL)requestReset;
@end

/** Whether any of a mask's layers is a picture or a gradient. Each layer is its kind, and what it is made of behind that. */
static BOOL HasMask(NSArray *layers) {
  for (id part in layers) {
    if (![part isKindOfClass:NSNumber.class] || [part unsignedIntegerValue] != LynxBackgroundImageNone) {
      return YES;
    }
  }
  return NO;
}

/** An element made from Lynx's `Base`. */
#define ELEMENT(Name, Base)                                                      \
  @interface Name : Base                                                         \
  @end                                                                           \
  @implementation Name                                                           \
  -(void)setMaskImage : (NSArray *)layers requestReset : (BOOL)requestReset {    \
    [super setMaskImage:layers requestReset:requestReset || !HasMask(layers)];   \
  }                                                                              \
  @end

ELEMENT(AuwlaView, LynxUIView)
ELEMENT(AuwlaScroller, LynxUIScroller)
ELEMENT(AuwlaText, LynxUIText)

@implementation Elements

+ (void)addTo:(LynxConfig *)config {
  [config registerUI:AuwlaView.class withName:@"view"];
  [config registerUI:AuwlaScroller.class withName:@"scroll-view"];
  [config registerUI:AuwlaText.class withName:@"text"];
  // What measures the words. Lynx does not look for its own once there is another class for how they are drawn.
  [config registerShadowNode:LynxTextShadowNode.class withName:@"text"];
  // Not `image`: Lynx puts its own in the place of any other.
}

@end

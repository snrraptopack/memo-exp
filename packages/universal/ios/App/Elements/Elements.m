#import "Elements.h"
#import "Blur.h"
#import "Canvas.h"
#import "Drawing.h"
#import "Fields.h"
#import "Mask.h"
#import "Spoken.h"
#import "WebPage.h"
#import "Words.h"

#import <Lynx/LynxUIScroller.h>
#import <Lynx/LynxUIText.h>
#import <Lynx/LynxUIView.h>

/** An element made from Lynx's `Base`. */
#define ELEMENT(Name, Base)                                    \
  @interface Name : Base                                       \
  @property(nonatomic, strong, nullable) Spoken *spoken;       \
  @end                                                         \
  @implementation Name                                         \
  MASK                                                         \
  SPOKEN                                                       \
  @end

ELEMENT(AuwlaView, LynxUIView)
ELEMENT(AuwlaScroller, LynxUIScroller)
ELEMENT(AuwlaText, LynxUIText)

@implementation Elements

+ (void)addTo:(LynxConfig *)config {
  [config registerUI:AuwlaView.class withName:@"view"];
  [config registerUI:AuwlaScroller.class withName:@"scroll-view"];
  [config registerUI:AuwlaText.class withName:@"text"];
  // What measures the words. Without it there are none: Lynx does not look for its own once `text` is drawn by ours.
  [Words addTo:config];
  [Fields addTo:config];
  [Canvas addTo:config];
  [Blur addTo:config];
  [Drawing addTo:config];
  [WebPage addTo:config];
  // Not `image`: Lynx puts its own in the place of any other.
}

@end

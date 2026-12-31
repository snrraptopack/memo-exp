#import "Blur.h"
#import "Mask.h"
#import "Spoken.h"

#import <Lynx/LynxBackgroundManager.h>
#import <Lynx/LynxBackgroundUtils.h>
#import <Lynx/LynxUIView.h>

// ---- What blurs ------------------------------------------------------------------------------

/** A view whose shape is a path, for what is to be seen of another. */
@interface AuwlaShape : UIView
@end

@implementation AuwlaShape
+ (Class)layerClass {
  return CAShapeLayer.class;
}
@end

/**
 * The iPhone's own blur without its colors. The iPhone has only whole looks to choose from (`UIBlurEffectStyle`): each blurs by
 * a radius of its own, makes the colors stronger, and lays a veil over them. Of the parts that it makes them from, this leaves
 * the blur. Where it does not find that, as in an iOS to come, the look stays whole.
 */
@interface AuwlaBackdrop : UIVisualEffectView
@property(nonatomic) CGFloat radius;
@end

@implementation AuwlaBackdrop

- (instancetype)init {
  self = [super initWithEffect:[UIBlurEffect effectWithStyle:UIBlurEffectStyleLight]];
  if (self) {
    self.userInteractionEnabled = NO;
    self.accessibilityElementsHidden = YES;
    self.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
  }
  return self;
}

- (void)setRadius:(CGFloat)radius {
  if (_radius != radius) {
    _radius = radius;
    self.hidden = radius <= 0;
    [self leaveOnlyTheBlur];
  }
}

// The iPhone makes the parts anew at each of these.

- (void)didMoveToWindow {
  [super didMoveToWindow];
  [self leaveOnlyTheBlur];
}

- (void)traitCollectionDidChange:(UITraitCollection *)previous {
  [super traitCollectionDidChange:previous];
  [self leaveOnlyTheBlur];
}

- (void)layoutSubviews {
  [super layoutSubviews];
  [self leaveOnlyTheBlur];
}

- (void)leaveOnlyTheBlur {
  UIView *blurring = nil;
  id blur = nil;
  for (UIView *part in self.subviews) {
    for (id filter in part.layer.filters) {
      if (blur == nil && [[filter description] containsString:@"gaussianBlur"]) {
        blurring = part;
        blur = filter;
      }
    }
  }
  if (blur == nil) {
    return;
  }
  [blur setValue:@(self.radius) forKey:@"inputRadius"];
  blurring.layer.filters = @[ blur ];
  blurring.backgroundColor = nil;
  for (UIView *part in self.subviews) {
    part.hidden = part != blurring;
  }
}

@end

// ---- The element -----------------------------------------------------------------------------

@interface AuwlaBlur : LynxUIView
@property(nonatomic, strong, nullable) Spoken *spoken;
@end

@implementation AuwlaBlur {
  AuwlaBackdrop *_backdrop;
}

MASK
SPOKEN

- (UIView *)createView {
  UIView *view = [super createView];
  _backdrop = [AuwlaBackdrop new];
  _backdrop.frame = view.bounds;
  // Behind all that is in the box, and after it in the list: Lynx counts what it puts in from the first. The box's background
  // is behind the box, so that is blurred along with the page, which a color does not show.
  _backdrop.layer.zPosition = -1000000;
  [view addSubview:_backdrop];
  return view;
}

/** `12px`, or the number alone. */
LYNX_PROP_SETTER("blur-radius", setBlurRadius, NSString *) {
  _backdrop.radius = requestReset ? 0 : [[NSString stringWithFormat:@"%@", value] doubleValue];
}

- (void)onNodeReady {
  [super onNodeReady];
  [self fitBackdrop];
}

- (void)updateFrame:(CGRect)frame
            withPadding:(UIEdgeInsets)padding
                 border:(UIEdgeInsets)border
                 margin:(UIEdgeInsets)margin
    withLayoutAnimation:(BOOL)with {
  [super updateFrame:frame withPadding:padding border:border margin:margin withLayoutAnimation:with];
  [self fitBackdrop];
}

/** Keep the blur within the box's border and its round corners. The border is behind the box too, and a thin one was blurred away. */
- (void)fitBackdrop {
  CGRect box = self.view.bounds;
  if (CGRectIsEmpty(box)) {
    return;
  }
  LynxBackgroundManager *look = self.backgroundManager;
  CGPathRef path = [LynxBackgroundUtils createBezierPathWithRoundedRect:box borderRadii:look.borderRadius edgeInsets:look.borderWidth];
  CGRect inside = CGRectNull;
  if (CGPathIsRect(path, &inside) && CGRectContainsRect(inside, box)) {
    _backdrop.maskView = nil;
  } else {
    AuwlaShape *shape = [[AuwlaShape alloc] initWithFrame:box];
    ((CAShapeLayer *)shape.layer).path = path;
    _backdrop.maskView = shape;
  }
  CGPathRelease(path);
}

@end

@implementation Blur

+ (void)addTo:(LynxConfig *)config {
  [config registerUI:AuwlaBlur.class withName:@"blur-view"];
}

@end

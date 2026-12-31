#import "TouchAction.h"

#import <Lynx/LynxPropsProcessor.h>
#import <Lynx/LynxUI.h>
#import <UIKit/UIGestureRecognizerSubclass.h>
#import <objc/runtime.h>

/** How far a finger goes before it counts as moving some way, in points: less than makes a scroll view begin. */
static const CGFloat BEGINS_AT = 4;

// ---- What an element says --------------------------------------------------------------------

/** Under this a view keeps what its element says. Only its address counts. */
static char saidKey;

/** Any element may say it, so this goes to the class that all of Lynx's are made from. */
@interface LynxUI (TouchAction)
@end

@implementation LynxUI (TouchAction)

LYNX_PROP_SETTER("touch-action", setAuwlaTouchAction, NSString *) {
  objc_setAssociatedObject(self.view, &saidKey, requestReset ? nil : value, OBJC_ASSOCIATION_COPY_NONATOMIC);
}

@end

// ---- The touch -------------------------------------------------------------------------------

@implementation TouchAction {
  CGPoint _down;
  /** Whether the element under the finger has moves to the side, and up and down, for itself. */
  BOOL _hasAcross;
  BOOL _hasDown;
}

- (instancetype)initWithTarget:(id)target action:(SEL)action {
  self = [super initWithTarget:target action:action];
  if (self) {
    // The page hears of all of the touch.
    self.cancelsTouchesInView = NO;
    self.delaysTouchesEnded = NO;
  }
  return self;
}

- (void)touchesBegan:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
  [super touchesBegan:touches withEvent:event];
  // The first finger decides for those that come after it.
  UITouch *first = self.numberOfTouches > touches.count ? nil : touches.anyObject;
  for (UITouch *touch in touches) {
    if (touch != first) {
      [self ignoreTouch:touch forEvent:event];
    }
  }
  if (first == nil) {
    return;
  }
  _down = [first locationInView:nil];
  [self findWhatItHas:first.view];
  if (!_hasAcross && !_hasDown) {
    self.state = UIGestureRecognizerStateFailed;
  }
}

- (void)touchesMoved:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
  [super touchesMoved:touches withEvent:event];
  if (self.state != UIGestureRecognizerStatePossible) {
    self.state = UIGestureRecognizerStateChanged;
    return;
  }
  CGPoint at = [touches.anyObject locationInView:nil];
  CGFloat across = fabs(at.x - _down.x);
  CGFloat down = fabs(at.y - _down.y);
  if (MAX(across, down) > BEGINS_AT) {
    BOOL isHeld = across > down ? _hasAcross : _hasDown;
    self.state = isHeld ? UIGestureRecognizerStateBegan : UIGestureRecognizerStateFailed;
  }
}

- (void)touchesEnded:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
  [super touchesEnded:touches withEvent:event];
  self.state = self.state == UIGestureRecognizerStatePossible ? UIGestureRecognizerStateFailed : UIGestureRecognizerStateEnded;
}

- (void)touchesCancelled:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
  [super touchesCancelled:touches withEvent:event];
  self.state = self.state == UIGestureRecognizerStatePossible ? UIGestureRecognizerStateFailed : UIGestureRecognizerStateCancelled;
}

/**
 * Ask the view under the finger, and all that it is in. As on the web, what is outside of a scroll view has no say in how a
 * finger scrolls that one.
 */
- (void)findWhatItHas:(nullable UIView *)view {
  _hasAcross = NO;
  _hasDown = NO;
  BOOL asksAcross = YES;
  BOOL asksDown = YES;
  for (UIView *at = view; at != nil && at != self.view && (asksAcross || asksDown); at = at.superview) {
    NSString *may = objc_getAssociatedObject(at, &saidKey);
    if (may != nil) {
      _hasAcross |= asksAcross && ![may isEqualToString:@"pan-x"];
      _hasDown |= asksDown && ![may isEqualToString:@"pan-y"];
    }
    if ([at isKindOfClass:UIScrollView.class]) {
      UIScrollView *scrollView = (UIScrollView *)at;
      asksAcross = asksAcross && scrollView.contentSize.width <= scrollView.bounds.size.width + 0.5;
      asksDown = asksDown && scrollView.contentSize.height <= scrollView.bounds.size.height + 0.5;
    }
  }
}

// ---- Which others it is about: the scroll views, and nothing else ----------------------------

/** Whether `other` is what scrolls a scroll view. */
static BOOL Scrolls(UIGestureRecognizer *other) {
  return [other isKindOfClass:UIPanGestureRecognizer.class] && [other.view isKindOfClass:UIScrollView.class];
}

- (BOOL)shouldBeRequiredToFailByGestureRecognizer:(UIGestureRecognizer *)other {
  return Scrolls(other);
}

- (BOOL)canPreventGestureRecognizer:(UIGestureRecognizer *)other {
  return Scrolls(other);
}

- (BOOL)canBePreventedByGestureRecognizer:(UIGestureRecognizer *)other {
  return NO;
}

@end

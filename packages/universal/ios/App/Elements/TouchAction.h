#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

/**
 * `touch-action`: which way a finger that comes down on an element may scroll what the element is in. A canvas to draw on has
 * `none`, and a row that is swiped to the side `pan-y`. `PageView.java` does it on Android.
 *
 * The iPhone's scroll views wait for this before they begin, and get no more of a touch once it moves a way that the element
 * has for itself. Where no element says anything, which is nearly everywhere, they need not wait at all. The page's code hears
 * of the touch in either case.
 *
 * The page says it in the attribute `touch-action`, with `none`, `pan-x` or `pan-y` (`lynx/layout/touch-action.ts`).
 *
 * https://developer.mozilla.org/en-US/docs/Web/CSS/touch-action
 */
@interface TouchAction : UIGestureRecognizer
@end

NS_ASSUME_NONNULL_END

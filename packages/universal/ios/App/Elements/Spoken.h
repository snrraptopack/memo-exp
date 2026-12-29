#import <Lynx/LynxPropsProcessor.h>
#import <Lynx/LynxUI.h>

NS_ASSUME_NONNULL_BEGIN

/**
 * What the iPhone's screen reader (VoiceOver) says of an element. The page tells it with the attributes that Android gets, too
 * (`lynx/tree/accessibility.ts`), and there the phone does the rest. Of the iPhone, Lynx 4.3.0 asks more:
 *
 * - The words inside a button are its name only if somebody gathers them.
 * - What is one thing to the reader hides all that is in it. A panel with a name would hide its buttons.
 * - Lynx has no word for a role, and an element's states took the place of its words, also when it had no state: a heading was
 *   silent.
 */
@interface Spoken : NSObject

- (instancetype)initWithElement:(LynxUI *)element;

/** What it is: `button`, `link`, `image` and so on, or nothing for a box or a panel. */
@property(nonatomic, copy, nullable) NSString *role;
@property(nonatomic, copy, nullable) NSString *label;
/** `selected, expanded`. */
@property(nonatomic, copy, nullable) NSString *states;
@property(nonatomic) BOOL isHeading;

@end

/** What Lynx calls for the name in each of its elements, and does not say in its headers. */
@interface LynxUI (Spoken)
- (void)setAccessibilityLabel:(NSString *)label requestReset:(BOOL)requestReset;
@end

NS_ASSUME_NONNULL_END

/** In the `@implementation` of an element made from Lynx's, with a property `spoken`. */
#define SPOKEN                                                                    \
  -(Spoken *)said {                                                               \
    if (self.spoken == nil) {                                                     \
      self.spoken = [[Spoken alloc] initWithElement:self];                        \
    }                                                                             \
    return self.spoken;                                                           \
  }                                                                               \
  -(void)setAccessibilityLabel : (NSString *)label requestReset : (BOOL)reset {   \
    [super setAccessibilityLabel:label requestReset:reset];                       \
    [self said].label = reset ? nil : label;                                      \
  }                                                                               \
  /* Whether it is one thing to the reader is found out here, from the others. */ \
  LYNX_PROP_SETTER("accessibility-element", setAccessibilityElement, BOOL) {}     \
  LYNX_PROP_SETTER("accessibility-status", setAccessibilityRole, NSString *) {    \
    [self said].states = requestReset ? nil : value;                              \
  }                                                                               \
  LYNX_PROP_SETTER("accessibility-role-description", setRoleName, NSString *) {   \
    [self said].role = requestReset ? nil : value;                                \
  }                                                                               \
  LYNX_PROP_SETTER("accessibility-heading", setHeading, BOOL) {                   \
    [self said].isHeading = !requestReset && value;                               \
  }

#import "Spoken.h"

#import <Lynx/LynxUIText.h>

/** What the iPhone says after the name, in the person's language, and how it lets it be used. */
static UIAccessibilityTraits TraitsFor(NSString *role) {
  if (role.length == 0) {
    return UIAccessibilityTraitNone;
  }
  NSDictionary<NSString *, NSNumber *> *known = @{
    @"link" : @(UIAccessibilityTraitLink),
    @"image" : @(UIAccessibilityTraitImage),
    @"progressbar" : @(UIAccessibilityTraitUpdatesFrequently),
  };
  // The rest is pressed: a button, a checkbox, a tab, an option.
  return known[role] == nil ? UIAccessibilityTraitButton : known[role].unsignedLongLongValue;
}

static BOOL IsHidden(UIView *view) {
  return view.hidden || view.accessibilityElementsHidden;
}

/** Whether the reader has something to stop at in `view`. */
static BOOL HoldsSomething(UIView *view) {
  for (UIView *child in view.subviews) {
    if (!IsHidden(child) && (child.isAccessibilityElement || HoldsSomething(child))) {
      return YES;
    }
  }
  return NO;
}

/** Add what is said in `view`, in the order it stands there. */
static void Gather(UIView *view, NSMutableArray<NSString *> *words) {
  for (UIView *child in view.subviews) {
    if (IsHidden(child)) {
      continue;
    }
    NSString *label = child.isAccessibilityElement ? child.accessibilityLabel : nil;
    if (label.length > 0) {
      [words addObject:label];
    } else {
      Gather(child, words);
    }
  }
}

static NSString *WordsIn(UIView *view) {
  NSMutableArray<NSString *> *words = [NSMutableArray array];
  Gather(view, words);
  return [words componentsJoinedByString:@" "];
}

@interface Spoken ()
@property(nonatomic, weak) LynxUI *element;
@end

@implementation Spoken

- (instancetype)initWithElement:(LynxUI *)element {
  self = [super init];
  if (self) {
    _element = element;
  }
  return self;
}

- (void)setRole:(NSString *)role {
  _role = [role copy];
  [self tell];
}

- (void)setLabel:(NSString *)label {
  _label = [label copy];
  [self tell];
}

- (void)setIsHeading:(BOOL)isHeading {
  _isHeading = isHeading;
  [self tell];
}

- (void)setStates:(NSString *)states {
  // Without any, now or before, the value is left to Lynx (`accessibility-value`).
  if (states.length > 0 || _states.length > 0) {
    self.element.view.accessibilityValue = states;
  }
  _states = [states copy];
  [self tell];
}

/** Tell the system. What changes by itself, it asks for when the reader comes by. */
- (void)tell {
  UIView *view = self.element.view;
  BOOL isText = [self.element isKindOfClass:LynxUIText.class];

  UIAccessibilityTraits traits = isText ? UIAccessibilityTraitStaticText : UIAccessibilityTraitNone;
  traits |= TraitsFor(self.role);
  if (self.isHeading) {
    traits |= UIAccessibilityTraitHeader;
  }
  if ([[self.states componentsSeparatedByString:@", "] containsObject:@"selected"]) {
    traits |= UIAccessibilityTraitSelected;
  }
  view.accessibilityTraits = traits;

  // Words are one thing anyway, and Lynx gives them as the name.
  if (isText) {
    return;
  }

  BOOL isOneThing = self.role.length > 0;
  BOOL hasLabel = self.label.length > 0;
  view.isAccessibilityElement = isOneThing || hasLabel;
  // The reader says the name of a panel as it comes into it.
  view.accessibilityContainerType = hasLabel && !isOneThing ? UIAccessibilityContainerTypeSemanticGroup : UIAccessibilityContainerTypeNone;

  if (@available(iOS 17.0, *)) {
    __weak UIView *asked = view;
    view.accessibilityLabelBlock = isOneThing && !hasLabel ? ^NSString * { return WordsIn(asked); } : nil;
    // With a name and nothing else, it is one thing unless there is something in it.
    view.isAccessibilityElementBlock = hasLabel && !isOneThing ? ^BOOL { return !HoldsSomething(asked); } : nil;
  }
}

@end

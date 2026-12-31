#import "Words.h"

#import <CoreText/CoreText.h>
#import <Lynx/LynxFontFaceManager.h>
#import <Lynx/LynxInlineTextShadowNode.h>
#import <Lynx/LynxInlineTruncationShadowNode.h>
#import <Lynx/LynxTextShadowNode.h>
#import <Lynx/LynxTextStyle.h>
#import <Lynx/LynxUIContext.h>

// ---- `font-variation-settings` and its like ------------------------------------------------
//
// Lynx 4.3.0 stops the app at the first words that have `font-variation-settings` or `font-feature-settings`: it calls a
// method on the setting's name that a text does not have. Auwla's pages have the first one everywhere, for fonts with all
// weights in one file (`firstWeights`, `src/build/native-build.ts`). It also makes the font anew by its name, and the
// iPhone's own font cannot be had by name: the words would be in Times.
//
// So Lynx is not told of these settings. It chooses the font by its family, size and weight, and ours go on from there.

/** The words' style, with the settings that Lynx is not told of. */
@interface AuwlaTextStyle : LynxTextStyle
/** `["wght", 700, …]`: a name and its value, by turns. */
@property(nonatomic, copy, nullable) NSArray *axes;
/** `["tnum", 1, …]`: likewise. */
@property(nonatomic, copy, nullable) NSArray *features;
/** `font-optical-sizing: auto`. */
@property(nonatomic) BOOL sizesByEye;
@end

/** An axis by the number that the system knows it by: its four letters, one after the other. */
static NSNumber *AxisNumber(NSString *name) {
  NSData *letters = [name dataUsingEncoding:NSASCIIStringEncoding];
  if (letters.length != 4) {
    return nil;
  }
  const uint8_t *at = letters.bytes;
  return @((uint32_t)at[0] << 24 | (uint32_t)at[1] << 16 | (uint32_t)at[2] << 8 | (uint32_t)at[3]);
}

/** The numbers of the axes that `font` has. Most fonts have none. Each font is asked once. */
static NSSet<NSNumber *> *AxesOf(UIFont *font) {
  static NSCache<NSString *, NSSet<NSNumber *> *> *known;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    known = [NSCache new];
  });

  NSSet<NSNumber *> *axes = [known objectForKey:font.fontName];
  if (axes == nil) {
    NSArray<NSDictionary *> *all = CFBridgingRelease(CTFontCopyVariationAxes((__bridge CTFontRef)font));
    NSArray *numbers = [all valueForKey:(__bridge NSString *)kCTFontVariationAxisIdentifierKey];
    axes = [NSSet setWithArray:numbers ?: @[]];
    [known setObject:axes forKey:font.fontName];
  }
  return axes;
}

@implementation AuwlaTextStyle

- (UIFont *)fontWithFontFaceContext:(LynxFontFaceContext *)context fontFaceObserver:(id<LynxFontFaceObserver>)observer {
  UIFont *font = [super fontWithFontFaceContext:context fontFaceObserver:observer];
  NSMutableDictionary<UIFontDescriptorAttributeName, id> *added = [NSMutableDictionary dictionary];

  NSDictionary *axes = [self axesFor:font];
  if (axes.count > 0) {
    added[(__bridge NSString *)kCTFontVariationAttribute] = axes;
  }
  NSArray *features = [self openTypeFeatures];
  if (features.count > 0) {
    added[(__bridge NSString *)kCTFontFeatureSettingsAttribute] = features;
  }
  if (added.count == 0) {
    return font;
  }
  return [UIFont fontWithDescriptor:[font.fontDescriptor fontDescriptorByAddingAttributes:added] size:font.pointSize];
}

/** The asked-for axes that `font` has, with their values. */
- (NSDictionary<NSNumber *, NSNumber *> *)axesFor:(UIFont *)font {
  if (self.axes.count < 2 && !self.sizesByEye) {
    return @{};
  }
  NSSet<NSNumber *> *has = AxesOf(font);
  if (has.count == 0) {
    return @{};
  }

  NSMutableDictionary<NSNumber *, NSNumber *> *values = [NSMutableDictionary dictionary];
  if (self.sizesByEye) {
    values[AxisNumber(@"opsz")] = @(font.pointSize);
  }
  for (NSUInteger at = 0; at + 1 < self.axes.count; at += 2) {
    NSNumber *axis = AxisNumber(self.axes[at]);
    if (axis != nil) {
      values[axis] = self.axes[at + 1];
    }
  }
  // The iPhone's own font, whose name begins with a dot, came in its weight already (`font-weight`).
  if ([font.fontName hasPrefix:@"."]) {
    [values removeObjectForKey:AxisNumber(@"wght")];
  }
  for (NSNumber *axis in values.allKeys) {
    if (![has containsObject:axis]) {
      [values removeObjectForKey:axis];
    }
  }
  return values;
}

/** The features as the system takes them: each with its own name and value. */
- (NSArray<NSDictionary *> *)openTypeFeatures {
  NSMutableArray<NSDictionary *> *features = [NSMutableArray array];
  for (NSUInteger at = 0; at + 1 < self.features.count; at += 2) {
    [features addObject:@{
      (__bridge NSString *)kCTFontOpenTypeFeatureTag : self.features[at],
      (__bridge NSString *)kCTFontOpenTypeFeatureValue : self.features[at + 1],
    }];
  }
  return features;
}

@end

/** How Lynx writes `font-optical-sizing: auto`. It has a name for it, but not in the headers an app gets. */
static const int kSizedByEye = 1;

/** And `font-style: italic`. */
static const LynxFontStyleType kItalic = 1;

/** An element with words made from Lynx's `Base`. The setters are those that Lynx calls for the styles. */
#define WORDS(Name, Base)                                                            \
  @interface Name : Base                                                             \
  @end                                                                               \
  @implementation Name                                                               \
  -(instancetype)initWithSign : (NSInteger)sign tagName : (NSString *)tagName {      \
    self = [super initWithSign:sign tagName:tagName];                                \
    if (self) {                                                                      \
      self.textStyle = [AuwlaTextStyle new];                                         \
    }                                                                                \
    return self;                                                                     \
  }                                                                                  \
  -(void)setFontVariationSettings : (NSArray *)axes requestReset : (BOOL)reset {     \
    ((AuwlaTextStyle *)self.textStyle).axes = reset ? nil : axes;                    \
    [self markStyleDirty];                                                           \
    [self setNeedsLayout];                                                           \
  }                                                                                  \
  -(void)setFontFeatureSettings : (NSArray *)features requestReset : (BOOL)reset {   \
    ((AuwlaTextStyle *)self.textStyle).features = reset ? nil : features;            \
    [self markStyleDirty];                                                           \
    [self setNeedsLayout];                                                           \
  }                                                                                  \
  -(void)setFontOpticalSizing : (int)sizing requestReset : (BOOL)reset {             \
    ((AuwlaTextStyle *)self.textStyle).sizesByEye = !reset && sizing == kSizedByEye; \
    [self markStyleDirty];                                                           \
    [self setNeedsLayout];                                                           \
  }                                                                                  \
  @end

WORDS(AuwlaTextWords, LynxTextShadowNode)
WORDS(AuwlaInlineWords, LynxInlineTextShadowNode)
WORDS(AuwlaTruncationWords, LynxInlineTruncationShadowNode)

@implementation Words

/**
 * The web's names for a sort of font, and the iPhone's font of that sort, as Safari has them (`AppFonts.java` on Android).
 * The system knows a font by its own name alone, so words in `serif` had its usual font.
 */
static void NameTheSorts(void) {
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    NSDictionary<NSString *, NSString *> *sorts = @{
      @"serif" : @"Times New Roman",
      @"ui-serif" : @"Times New Roman",
      @"monospace" : @"Menlo",
      @"ui-monospace" : @"Menlo",
      @"cursive" : @"Snell Roundhand",
      @"fantasy" : @"Papyrus",
    };
    [sorts enumerateKeysAndObjectsUsingBlock:^(NSString *sort, NSString *font, BOOL *stop) {
      [LynxFontFaceManager.sharedManager registerFamilyName:font withAliasName:sort];
    }];
  });
}

+ (void)addTo:(LynxConfig *)config {
  NameTheSorts();
  [config registerShadowNode:AuwlaTextWords.class withName:@"text"];
  [config registerShadowNode:AuwlaInlineWords.class withName:@"inline-text"];
  [config registerShadowNode:AuwlaTruncationWords.class withName:@"inline-truncation"];
}

+ (UIFont *)fontIn:(NSString *)families size:(CGFloat)size weight:(int)weight isItalic:(BOOL)isItalic page:(LynxUIContext *)page {
  // The system's name for each weight of CSS, from 100 to 900.
  const CGFloat weights[] = {
      UIFontWeightUltraLight, UIFontWeightThin, UIFontWeightLight, UIFontWeightRegular, UIFontWeightMedium,
      UIFontWeightSemibold, UIFontWeightBold, UIFontWeightHeavy, UIFontWeightBlack,
  };
  AuwlaTextStyle *style = [AuwlaTextStyle new];
  style.fontSize = size;
  style.fontWeight = weights[MAX(1, MIN(9, (weight + 50) / 100)) - 1];
  if (isItalic) {
    style.fontStyle = kItalic;
  }
  style.fontFamilyName = families;
  // A font with all weights in one file draws the asked one itself.
  style.axes = @[ @"wght", @(weight) ];
  style.sizesByEye = YES;
  // Whoever draws asks again the next time, so nobody has to be told of a font that comes later.
  id<LynxFontFaceObserver> nobody = nil;
  return [style fontWithFontFaceContext:page.fontFaceContext fontFaceObserver:nobody];
}

@end

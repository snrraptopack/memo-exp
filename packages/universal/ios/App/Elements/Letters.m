#import "Letters.h"

static CTFontRef FontOf(CTRunRef run) {
  return (__bridge CTFontRef)((__bridge NSDictionary *)CTRunGetAttributes(run))[(__bridge NSString *)kCTFontAttributeName];
}

/** A path as an `<svg>` has it: `M 0 0 L 10 0 Z`. */
static NSString *PathText(CGPathRef path) {
  NSMutableString *text = [NSMutableString string];
  CGPathApplyWithBlock(path, ^(const CGPathElement *step) {
    static const char *const NAMES[] = {"M", "L", "Q", "C", "Z"};
    static const int POINTS[] = {1, 1, 2, 3, 0};
    [text appendFormat:text.length == 0 ? @"%s" : @" %s", NAMES[step->type]];
    for (int index = 0; index < POINTS[step->type]; index++) {
      // To the thousandth, which nobody sees.
      [text appendFormat:@" %g %g", round(step->points[index].x * 1000) / 1000, round(step->points[index].y * 1000) / 1000];
    }
  });
  return text;
}

@implementation Letters

+ (CTLineRef)createLineOf:(NSString *)text font:(UIFont *)font {
  NSDictionary *look = @{
    (__bridge NSString *)kCTFontAttributeName : font,
    (__bridge NSString *)kCTForegroundColorFromContextAttributeName : @YES,
  };
  NSAttributedString *words = [[NSAttributedString alloc] initWithString:text attributes:look];
  return CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)words);
}

+ (BOOL)hasOwnColors:(CTRunRef)run {
  return (CTFontGetSymbolicTraits(FontOf(run)) & kCTFontTraitColorGlyphs) != 0;
}

+ (CGPathRef)createOutlinesOf:(CTLineRef)line place:(CGAffineTransform)place {
  CGMutablePathRef outlines = CGPathCreateMutable();
  for (id each in (__bridge NSArray *)CTLineGetGlyphRuns(line)) {
    CTRunRef run = (__bridge CTRunRef)each;
    CFIndex count = CTRunGetGlyphCount(run);
    CGGlyph *glyphs = calloc(MAX(count, 1), sizeof(CGGlyph));
    CGPoint *positions = calloc(MAX(count, 1), sizeof(CGPoint));
    CTRunGetGlyphs(run, CFRangeMake(0, 0), glyphs);
    CTRunGetPositions(run, CFRangeMake(0, 0), positions);
    for (CFIndex index = 0; index < count; index++) {
      CGPathRef letter = CTFontCreatePathForGlyph(FontOf(run), glyphs[index], NULL);
      if (letter != NULL) {
        CGAffineTransform there = CGAffineTransformTranslate(place, positions[index].x, positions[index].y);
        CGPathAddPath(outlines, &there, letter);
        CGPathRelease(letter);
      }
    }
    free(glyphs);
    free(positions);
  }
  return outlines;
}

+ (NSDictionary<NSString *, NSNumber *> *)sizeOf:(NSString *)text font:(UIFont *)font {
  CTLineRef line = [self createLineOf:text font:font];
  CGFloat width = CTLineGetTypographicBounds(line, NULL, NULL, NULL);
  CFRelease(line);
  // The iPhone has what is below the line as less than nothing.
  return @{ @"width" : @(width), @"ascent" : @(font.ascender), @"descent" : @(-font.descender) };
}

+ (NSDictionary<NSString *, id> *)outlinesOf:(NSString *)text font:(UIFont *)font {
  NSMutableDictionary<NSString *, id> *answer = [[self sizeOf:text font:font] mutableCopy];
  CTLineRef line = [self createLineOf:text font:font];
  BOOL hasPictures = NO;
  for (id run in (__bridge NSArray *)CTLineGetGlyphRuns(line)) {
    hasPictures = hasPictures || [self hasOwnColors:(__bridge CTRunRef)run];
  }
  if (!hasPictures) {
    // The iPhone's letters go up from their line, and those of an `<svg>` down.
    CGPathRef outlines = [self createOutlinesOf:line place:CGAffineTransformMakeScale(1, -1)];
    answer[@"path"] = PathText(outlines);
    CGPathRelease(outlines);
  }
  CFRelease(line);
  return answer;
}

@end

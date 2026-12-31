#import "CanvasPicture.h"
#import "PictureStore.h"

#import <CoreText/CoreText.h>
#import <ImageIO/ImageIO.h>

/** More pixels than any phone could show, and more memory than an app gets. */
static const double MOST_PIXELS = 64000000;

/** Beyond any canvas. */
static const CGFloat FAR = 100000;

/** How many pieces a conic gradient is drawn in: each is a quarter of a degree. */
static const int PIECES = 1440;

/** Draws something, or leaves only its place to be drawn on, on `on`. */
typedef void (^Drawing)(CGContextRef on);

// ---- Reading the parts of a line -------------------------------------------------------------

typedef NSArray<NSString *> Parts;

static CGFloat NumberIn(NSString *text) {
  return text.doubleValue;
}

/** Four numbers of `parts` from the one at `first` on, as a box. */
static CGRect BoxIn(Parts *parts, NSUInteger first) {
  return CGRectMake(NumberIn(parts[first]), NumberIn(parts[first + 1]), NumberIn(parts[first + 2]), NumberIn(parts[first + 3]));
}

typedef struct {
  CGFloat red, green, blue, alpha;
} Rgba;

/** `#rrggbbaa`. */
static Rgba ColorIn(NSString *text) {
  uint32_t value = (uint32_t)strtoul(text.UTF8String + 1, NULL, 16);
  return (Rgba){(value >> 24) / 255.0, (value >> 16 & 0xFF) / 255.0, (value >> 8 & 0xFF) / 255.0, (value & 0xFF) / 255.0};
}

/** The caller releases it. */
static CGColorRef CreateColor(Rgba color) {
  return CGColorCreateSRGB(color.red, color.green, color.blue, color.alpha);
}

/** `a b c d e f`, or nothing for one that changes nothing. */
static CGAffineTransform MatrixIn(NSString *text) {
  if (text.length == 0) {
    return CGAffineTransformIdentity;
  }
  Parts *n = [text componentsSeparatedByString:@" "];
  return CGAffineTransformMake(NumberIn(n[0]), NumberIn(n[1]), NumberIn(n[2]), NumberIn(n[3]), NumberIn(n[4]), NumberIn(n[5]));
}

/** `M 0 0 L 10 0 Z`, always with a space between, and with nothing in it but `M`, `L`, `Q`, `C` and `Z`. The caller releases it. */
static CGPathRef CreatePath(NSString *text) {
  CGMutablePathRef path = CGPathCreateMutable();
  // It may have thousands of numbers, so no text is made of each.
  const char *at = text.UTF8String;
  while (*at != '\0') {
    char step = *at++;
    int count = step == 'M' || step == 'L' ? 2 : step == 'Q' ? 4 : step == 'C' ? 6 : 0;
    double n[6];
    for (int index = 0; index < count; index++) {
      char *end;
      n[index] = strtod(at, &end);
      at = end;
    }
    switch (step) {
      case 'M':
        CGPathMoveToPoint(path, NULL, n[0], n[1]);
        break;
      case 'L':
        CGPathAddLineToPoint(path, NULL, n[0], n[1]);
        break;
      case 'Q':
        CGPathAddQuadCurveToPoint(path, NULL, n[0], n[1], n[2], n[3]);
        break;
      case 'C':
        CGPathAddCurveToPoint(path, NULL, n[0], n[1], n[2], n[3], n[4], n[5]);
        break;
      case 'Z':
        if (!CGPathIsEmpty(path)) {
          CGPathCloseSubpath(path);
        }
        break;
      default:
        // The space between.
        break;
    }
  }
  return path;
}

/** What is painted after this is within `path` only. */
static void ClipTo(CGContextRef on, CGPathRef path, BOOL isEvenOdd) {
  if (CGPathIsEmpty(path)) {
    // Core Graphics takes no path at all for no clip.
    CGContextClipToRect(on, CGRectZero);
    return;
  }
  CGContextAddPath(on, path);
  if (isEvenOdd) {
    CGContextEOClip(on);
  } else {
    CGContextClip(on);
  }
}

static CGBlendMode BlendModeFor(NSString *mix) {
  static NSDictionary<NSString *, NSNumber *> *modes;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    modes = @{
      @"source-in" : @(kCGBlendModeSourceIn),
      @"source-out" : @(kCGBlendModeSourceOut),
      @"source-atop" : @(kCGBlendModeSourceAtop),
      @"destination-over" : @(kCGBlendModeDestinationOver),
      @"destination-in" : @(kCGBlendModeDestinationIn),
      @"destination-out" : @(kCGBlendModeDestinationOut),
      @"destination-atop" : @(kCGBlendModeDestinationAtop),
      @"lighter" : @(kCGBlendModePlusLighter),
      @"copy" : @(kCGBlendModeCopy),
      @"xor" : @(kCGBlendModeXOR),
      @"multiply" : @(kCGBlendModeMultiply),
      @"screen" : @(kCGBlendModeScreen),
      @"overlay" : @(kCGBlendModeOverlay),
      @"darken" : @(kCGBlendModeDarken),
      @"lighten" : @(kCGBlendModeLighten),
      @"color-dodge" : @(kCGBlendModeColorDodge),
      @"color-burn" : @(kCGBlendModeColorBurn),
      @"hard-light" : @(kCGBlendModeHardLight),
      @"soft-light" : @(kCGBlendModeSoftLight),
      @"difference" : @(kCGBlendModeDifference),
      @"exclusion" : @(kCGBlendModeExclusion),
      @"hue" : @(kCGBlendModeHue),
      @"saturation" : @(kCGBlendModeSaturation),
      @"color" : @(kCGBlendModeColor),
      @"luminosity" : @(kCGBlendModeLuminosity),
    };
  });
  // `source-over`, the usual one, is not among them.
  return modes[mix] == nil ? kCGBlendModeNormal : (CGBlendMode)modes[mix].intValue;
}

/** Whether it also changes where nothing is drawn. */
static BOOL TakesAwayAround(NSString *mix) {
  return [@[ @"source-in", @"source-out", @"destination-in", @"destination-atop", @"copy" ] containsObject:mix];
}

/** A picture on a canvas whose first row is the top one. Core Graphics draws one the other way round. */
static void DrawUpright(CGContextRef on, CGImageRef image, CGRect box) {
  CGContextSaveGState(on);
  CGContextTranslateCTM(on, CGRectGetMinX(box), CGRectGetMaxY(box));
  CGContextScaleCTM(on, 1, -1);
  CGContextDrawImage(on, CGRectMake(0, 0, CGRectGetWidth(box), CGRectGetHeight(box)), image);
  CGContextRestoreGState(on);
}

// ---- Gradients and patterns ------------------------------------------------------------------

/** The places and colours of a gradient, from its part at `first` on. */
typedef struct {
  int count;
  CGFloat *offsets;
  Rgba *colors;
} Stops;

/** Frees with `FreeStops`. */
static Stops StopsIn(Parts *parts, NSUInteger first) {
  Stops stops = {.count = (int)(parts.count - first) / 2};
  stops.offsets = calloc(MAX(stops.count, 1), sizeof(CGFloat));
  stops.colors = calloc(MAX(stops.count, 1), sizeof(Rgba));
  for (int stop = 0; stop < stops.count; stop++) {
    stops.offsets[stop] = NumberIn(parts[first + stop * 2]);
    stops.colors[stop] = ColorIn(parts[first + stop * 2 + 1]);
  }
  return stops;
}

static void FreeStops(Stops stops) {
  free(stops.offsets);
  free(stops.colors);
}

/** The colour at `place`, from 0 to 1. */
static Rgba ColorAt(Stops stops, CGFloat place) {
  if (place < stops.offsets[0]) {
    return stops.colors[0];
  }
  int last = 0;
  while (last + 1 < stops.count && stops.offsets[last + 1] <= place) {
    last++;
  }
  Rgba from = stops.colors[last];
  if (last + 1 == stops.count) {
    return from;
  }
  Rgba to = stops.colors[last + 1];
  CGFloat part = (place - stops.offsets[last]) / (stops.offsets[last + 1] - stops.offsets[last]);
  return (Rgba){
      from.red + (to.red - from.red) * part,
      from.green + (to.green - from.green) * part,
      from.blue + (to.blue - from.blue) * part,
      from.alpha + (to.alpha - from.alpha) * part,
  };
}

/** `conic,angle,x,y`: round a point, from that angle on. Core Graphics has it from iOS 17 on, so it is drawn in thin pieces. */
static void PaintConic(CGContextRef on, CGFloat angle, CGPoint middle, Stops stops) {
  // As far as the corner that is farthest from the middle.
  CGRect room = CGContextGetClipBoundingBox(on);
  CGFloat radius = 1 + hypot(MAX(fabs(CGRectGetMinX(room) - middle.x), fabs(CGRectGetMaxX(room) - middle.x)),
                             MAX(fabs(CGRectGetMinY(room) - middle.y), fabs(CGRectGetMaxY(room) - middle.y)));
  // The pieces lie side by side, and soft edges would show between them.
  CGContextSetShouldAntialias(on, false);
  for (int piece = 0; piece < PIECES; piece++) {
    CGFloat from = angle + 2 * M_PI * piece / PIECES;
    CGFloat to = angle + 2 * M_PI * (piece + 1) / PIECES;
    CGColorRef color = CreateColor(ColorAt(stops, (piece + 0.5) / PIECES));
    CGContextSetFillColorWithColor(on, color);
    CGColorRelease(color);
    CGContextMoveToPoint(on, middle.x, middle.y);
    CGContextAddLineToPoint(on, middle.x + radius * cos(from), middle.y + radius * sin(from));
    CGContextAddLineToPoint(on, middle.x + radius * cos(to), middle.y + radius * sin(to));
    CGContextFillPath(on);
  }
}

/** `linear,x0,y0,x1,y1`, and `radial,x0,y0,r0,x1,y1,r1`: from one circle to another. Then the stops. */
static void PaintGradient(CGContextRef on, Parts *style) {
  BOOL isLinear = [style[0] isEqualToString:@"linear"];
  BOOL isConic = [style[0] isEqualToString:@"conic"];
  Stops stops = StopsIn(style, isLinear ? 5 : isConic ? 4 : 7);
  // One without a colour paints nothing.
  if (stops.count > 0 && isConic) {
    PaintConic(on, NumberIn(style[1]), CGPointMake(NumberIn(style[2]), NumberIn(style[3])), stops);
  } else if (stops.count > 0) {
    NSMutableArray *colors = [NSMutableArray array];
    for (int stop = 0; stop < stops.count; stop++) {
      [colors addObject:CFBridgingRelease(CreateColor(stops.colors[stop]))];
    }
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGGradientRef gradient = CGGradientCreateWithColors(space, (__bridge CFArrayRef)colors, stops.offsets);
    CGGradientDrawingOptions onwards = kCGGradientDrawsBeforeStartLocation | kCGGradientDrawsAfterEndLocation;
    CGFloat n[6] = {0};
    for (int index = 0; index < (isLinear ? 4 : 6); index++) {
      n[index] = NumberIn(style[index + 1]);
    }
    // And one that goes nowhere paints nothing either.
    if (isLinear && (n[0] != n[2] || n[1] != n[3])) {
      CGContextDrawLinearGradient(on, gradient, CGPointMake(n[0], n[1]), CGPointMake(n[2], n[3]), onwards);
    } else if (!isLinear && (n[0] != n[3] || n[1] != n[4] || n[2] != n[5])) {
      CGContextDrawRadialGradient(on, gradient, CGPointMake(n[0], n[1]), MAX(0, n[2]), CGPointMake(n[3], n[4]), MAX(0, n[5]), onwards);
    }
    CGGradientRelease(gradient);
    CGColorSpaceRelease(space);
  }
  FreeStops(stops);
}

/** `pattern,b1,1,0,1,1,0,0,1,0,0`: a picture's name, whether it goes on to the sides, up and down, and is smooth, and its matrix. */
static void PaintPattern(CGContextRef on, Parts *style) {
  StoredPicture *picture = [PictureStore pictureNamed:style[1]];
  if (picture == nil) {
    return;
  }
  BOOL isAcross = [style[2] isEqualToString:@"1"];
  BOOL isDown = [style[3] isEqualToString:@"1"];
  CGContextConcatCTM(on, CGAffineTransformMake(NumberIn(style[5]), NumberIn(style[6]), NumberIn(style[7]), NumberIn(style[8]), NumberIn(style[9]), NumberIn(style[10])));
  CGContextSetInterpolationQuality(on, [style[4] isEqualToString:@"1"] ? kCGInterpolationDefault : kCGInterpolationNone);
  CGRect box = {CGPointZero, picture.size};
  if (!isAcross || !isDown) {
    // One that does not go on to a side has nothing there.
    CGContextClipToRect(on, CGRectMake(isAcross ? -FAR : 0, isDown ? -FAR : 0, isAcross ? 2 * FAR : box.size.width, isDown ? 2 * FAR : box.size.height));
  }
  if (!isAcross && !isDown) {
    DrawUpright(on, picture.image, box);
    return;
  }
  CGContextScaleCTM(on, 1, -1);
  CGContextDrawTiledImage(on, CGRectMake(0, -box.size.height, box.size.width, box.size.height), picture.image);
}

// ---- Lines -----------------------------------------------------------------------------------

/** `width,cap,join,miter,dashOffset,dash…`. */
static void SetPen(CGContextRef on, NSString *pen) {
  Parts *parts = [pen componentsSeparatedByString:@","];
  CGContextSetLineWidth(on, NumberIn(parts[0]));
  CGContextSetLineCap(on, [parts[1] isEqualToString:@"round"] ? kCGLineCapRound : [parts[1] isEqualToString:@"square"] ? kCGLineCapSquare : kCGLineCapButt);
  CGContextSetLineJoin(on, [parts[2] isEqualToString:@"round"] ? kCGLineJoinRound : [parts[2] isEqualToString:@"bevel"] ? kCGLineJoinBevel : kCGLineJoinMiter);
  CGContextSetMiterLimit(on, NumberIn(parts[3]));

  NSUInteger count = parts.count - 5;
  CGFloat *dash = calloc(MAX(count, 1), sizeof(CGFloat));
  CGFloat length = 0;
  for (NSUInteger index = 0; index < count; index++) {
    dash[index] = NumberIn(parts[index + 5]);
    length += dash[index];
  }
  // Dashes without any length are a whole line.
  if (length > 0) {
    // An odd number of them is gone through twice. The way into them must not be less than nothing.
    CGFloat round = count % 2 == 0 ? length : 2 * length;
    CGFloat offset = fmod(NumberIn(parts[4]), round);
    CGContextSetLineDash(on, offset < 0 ? offset + round : offset, dash, count);
  }
  free(dash);
}

// ---- Words -----------------------------------------------------------------------------------

/** One line of words in `font`, in the colour that is set where it is drawn. The caller releases it. */
static CTLineRef CreateLine(NSString *text, UIFont *font) {
  NSDictionary *look = @{
    (__bridge NSString *)kCTFontAttributeName : font,
    (__bridge NSString *)kCTForegroundColorFromContextAttributeName : @YES,
  };
  NSAttributedString *words = [[NSAttributedString alloc] initWithString:text attributes:look];
  return CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)words);
}

static CTFontRef FontOf(CTRunRef run) {
  return (__bridge CTFontRef)((__bridge NSDictionary *)CTRunGetAttributes(run))[(__bridge NSString *)kCTFontAttributeName];
}

/** Whether its letters are pictures with colours of their own: emoji. */
static BOOL HasOwnColors(CTRunRef run) {
  return (CTFontGetSymbolicTraits(FontOf(run)) & kCTFontTraitColorGlyphs) != 0;
}

/** The outlines of the letters in `line`, moved by `place`. Emoji have none. The caller releases it. */
static CGPathRef CreateOutlines(CTLineRef line, CGAffineTransform place) {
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

/** How much of the words stands before the point they are drawn at. */
static CGFloat PartBefore(NSString *align) {
  return [align isEqualToString:@"center"] ? 0.5 : [align isEqualToString:@"right"] || [align isEqualToString:@"end"] ? 1 : 0;
}

/** How far the line that the letters stand on is below the point they are drawn at. */
static CGFloat BaselineBelow(NSString *baseline, UIFont *font) {
  // The iPhone has what is below the line as less than nothing.
  if ([baseline isEqualToString:@"top"]) {
    return font.ascender;
  }
  if ([baseline isEqualToString:@"hanging"]) {
    return font.ascender * 0.8;
  }
  if ([baseline isEqualToString:@"middle"]) {
    return (font.ascender + font.descender) / 2;
  }
  if ([baseline isEqualToString:@"ideographic"] || [baseline isEqualToString:@"bottom"]) {
    return font.descender;
  }
  return 0;
}

// ---- The picture -----------------------------------------------------------------------------

@implementation CanvasPicture {
  CanvasFonts _fonts;
  /** Null for a canvas without a size. */
  CGContextRef _context;
  NSInteger _width;
  NSInteger _height;
  /** Those that show it, as long as they are there. */
  NSHashTable<id<CanvasView>> *_views;
}

- (instancetype)initWithFonts:(CanvasFonts)fonts {
  self = [super init];
  if (self) {
    _fonts = [fonts copy];
    _views = [NSHashTable weakObjectsHashTable];
  }
  return self;
}

- (void)dealloc {
  CGContextRelease(_context);
}

- (void)showIn:(id<CanvasView>)view {
  [_views addObject:view];
  [self showIt:@[ view ]];
}

- (void)showIt:(NSArray<id<CanvasView>> *)views {
  if (views.count == 0) {
    return;
  }
  CGImageRef image = [self copyImage];
  for (id<CanvasView> view in views) {
    [view show:image];
  }
  CGImageRelease(image);
}

- (nullable CGImageRef)copyImage {
  return _context == NULL ? NULL : CGBitmapContextCreateImage(_context);
}

- (void)draw:(NSString *)lines {
  for (NSString *line in [lines componentsSeparatedByString:@"\n"]) {
    if (line.length == 0) {
      continue;
    }
    Parts *parts = [line componentsSeparatedByString:@";"];
    if ([parts[0] isEqualToString:@"z"]) {
      [self beginWithWidth:parts[1].integerValue height:parts[2].integerValue];
    } else if (_context != NULL) {
      CGContextSaveGState(_context);
      [self drawLine:parts];
      CGContextRestoreGState(_context);
    }
  }
  [self showIt:_views.allObjects];
}

- (void)beginWithWidth:(NSInteger)width height:(NSInteger)height {
  CGContextRelease(_context);
  _context = NULL;
  _width = width;
  _height = height;
  if ((double)width * height > MOST_PIXELS) {
    NSLog(@"Auwla: a <canvas> of %ld × %ld is too large for a phone, so it stays empty.", (long)width, (long)height);
  } else if (width > 0 && height > 0) {
    _context = [self createSheet];
  }
}

/** A canvas as large as this one, with nothing on it. Its first row is the top one, as on the web. The caller releases it. */
- (CGContextRef)createSheet {
  CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  // In memory each pixel is blue, green, red, alpha, which is what the screen takes.
  CGContextRef sheet = CGBitmapContextCreate(NULL, _width, _height, 8, 0, space, (uint32_t)kCGImageAlphaPremultipliedFirst | (uint32_t)kCGBitmapByteOrder32Little);
  CGColorSpaceRelease(space);
  if (sheet != NULL) {
    CGContextTranslateCTM(sheet, 0, _height);
    CGContextScaleCTM(sheet, 1, -1);
  }
  return sheet;
}

- (CGRect)all {
  return CGRectMake(0, 0, _width, _height);
}

- (void)drawLine:(Parts *)parts {
  switch ([parts[0] characterAtIndex:0]) {
    case 'e':
      CGContextClearRect(_context, [self all]);
      break;
    case 'b': {
      CGColorRef color = CreateColor(ColorIn(parts[5]));
      CGContextSetFillColorWithColor(_context, color);
      CGColorRelease(color);
      CGContextFillRect(_context, BoxIn(parts, 1));
      break;
    }
    case 'p':
      [self putPixels:parts];
      break;
    case 's': {
      CGPathRef path = CreatePath(parts[9]);
      [self putShape:path isEvenOdd:[parts[8] isEqualToString:@"evenodd"] parts:parts more:nil];
      CGPathRelease(path);
      break;
    }
    case 'w':
      [self putWords:parts];
      break;
    case 'i':
      [self putPicture:parts];
      break;
    default:
      NSLog(@"Auwla: a <canvas> was told to draw something unknown: %@", parts[0]);
  }
}

/** A path, filled or as a line, with the look in `parts`, whose line is behind that. `more` is drawn after it, as a part of it. */
- (void)putShape:(CGPathRef)path isEvenOdd:(BOOL)isEvenOdd parts:(Parts *)parts more:(nullable Drawing)more {
  NSString *line = parts[7];
  [self put:parts
      drawing:^(CGContextRef on) {
        if (line.length > 0) {
          SetPen(on, line);
        }
        CGContextAddPath(on, path);
        CGContextDrawPath(on, line.length > 0 ? kCGPathStroke : isEvenOdd ? kCGPathEOFill : kCGPathFill);
      }
      clip:^(CGContextRef on) {
        if (line.length == 0 || CGPathIsEmpty(path)) {
          ClipTo(on, path, isEvenOdd);
          return;
        }
        SetPen(on, line);
        CGContextAddPath(on, path);
        CGContextReplacePathWithStrokedPath(on);
        if (CGContextIsPathEmpty(on)) {
          CGContextClipToRect(on, CGRectZero);
        } else {
          CGContextClip(on);
        }
      }
      more:more];
}

/** `w;<look>;<line>;x;y;most width;size;weight;italic;align;baseline;families;text`. */
- (void)putWords:(Parts *)parts {
  NSString *text = parts[17].stringByRemovingPercentEncoding ?: @"";
  UIFont *font = _fonts(parts[16].stringByRemovingPercentEncoding ?: @"", NumberIn(parts[11]), parts[12].intValue, [parts[13] isEqualToString:@"1"]);
  CTLineRef line = CreateLine(text, font);
  CGFloat width = CTLineGetTypographicBounds(line, NULL, NULL, NULL);
  CGFloat narrower = 1;
  if (parts[10].length > 0 && width > NumberIn(parts[10])) {
    // Narrower letters, as a browser squeezes them.
    narrower = NumberIn(parts[10]) / width;
    width = NumberIn(parts[10]);
  }
  CGFloat x = NumberIn(parts[8]) - width * PartBefore(parts[14]);
  CGFloat y = NumberIn(parts[9]) + BaselineBelow(parts[15], font);
  // Letters are the other way up than the canvas.
  CGAffineTransform place = CGAffineTransformMake(narrower, 0, 0, -1, x, y);

  if (parts[7].length == 0 && [parts[4] hasPrefix:@"#"]) {
    [self put:parts
        drawing:^(CGContextRef on) {
          CGContextConcatCTM(on, place);
          CGContextSetTextMatrix(on, CGAffineTransformIdentity);
          CGContextSetTextPosition(on, 0, 0);
          CTLineDraw(line, on);
        }
        clip:nil
        more:nil];
  } else {
    CGPathRef outlines = CreateOutlines(line, place);
    [self putShape:outlines
         isEvenOdd:NO
             parts:parts
              more:^(CGContextRef on) {
                CGContextConcatCTM(on, place);
                CGContextSetTextMatrix(on, CGAffineTransformIdentity);
                for (id each in (__bridge NSArray *)CTLineGetGlyphRuns(line)) {
                  if (HasOwnColors((__bridge CTRunRef)each)) {
                    CGContextSetTextPosition(on, 0, 0);
                    CTRunDraw((__bridge CTRunRef)each, on, CFRangeMake(0, 0));
                  }
                }
              }];
    CGPathRelease(outlines);
  }
  CFRelease(line);
}

/** `i;<look>;smooth;name;x;y;width;height;x;y;width;height`: a part of a picture, and the box it goes in. */
- (void)putPicture:(Parts *)parts {
  StoredPicture *picture = [PictureStore pictureNamed:parts[8]];
  CGRect from = BoxIn(parts, 9);
  CGRect to = BoxIn(parts, 13);
  if (picture == nil || CGRectIsEmpty(from) || CGRectIsEmpty(to)) {
    return;
  }
  CGFloat across = to.size.width / from.size.width;
  CGFloat down = to.size.height / from.size.height;
  CGRect whole = CGRectMake(to.origin.x - from.origin.x * across, to.origin.y - from.origin.y * down, picture.size.width * across, picture.size.height * down);
  BOOL isWhole = CGRectEqualToRect(from, (CGRect){CGPointZero, picture.size});
  BOOL isSmooth = [parts[7] isEqualToString:@"1"];

  // Its style says nothing.
  NSMutableArray<NSString *> *look = [parts mutableCopy];
  look[4] = @"#000000ff";
  [self put:look
      drawing:^(CGContextRef on) {
        if (!isWhole) {
          CGContextClipToRect(on, to);
        }
        // The best one looks at every pixel of a picture that is made much smaller.
        CGContextSetInterpolationQuality(on, isSmooth ? kCGInterpolationHigh : kCGInterpolationNone);
        DrawUpright(on, picture.image, whole);
      }
      clip:nil
      more:nil];
}

/**
 * Put something on the canvas with the look in `parts`: `matrix;mix;alpha;style;shadow;clips`, from the second part on.
 * `drawing` draws it in the colour that is set, and `clip` leaves only its place, for a style that is no colour. `more` is what
 * a style does not reach.
 */
- (void)put:(Parts *)parts drawing:(Drawing)drawing clip:(nullable Drawing)clip more:(nullable Drawing)more {
  CGAffineTransform matrix = MatrixIn(parts[1]);
  // Made as thin as nothing, there is nothing to see.
  if (matrix.a * matrix.d == matrix.b * matrix.c) {
    return;
  }
  if (parts[6].length > 0) {
    for (NSString *each in [parts[6] componentsSeparatedByString:@"|"]) {
      NSUInteger space = [each rangeOfString:@" "].location;
      CGPathRef path = CreatePath([each substringFromIndex:space + 1]);
      ClipTo(_context, path, [[each substringToIndex:space] isEqualToString:@"evenodd"]);
      CGPathRelease(path);
    }
  }

  if (!TakesAwayAround(parts[2])) {
    CGContextSetBlendMode(_context, BlendModeFor(parts[2]));
    [self draw:parts matrix:matrix on:_context drawing:drawing clip:clip more:more];
    return;
  }
  // It is drawn apart, and then all of that is put on the canvas, with what is transparent in it.
  CGContextRef apart = [self createSheet];
  if (apart == NULL) {
    return;
  }
  [self draw:parts matrix:matrix on:apart drawing:drawing clip:clip more:more];
  CGImageRef image = CGBitmapContextCreateImage(apart);
  CGContextSetBlendMode(_context, BlendModeFor(parts[2]));
  CGContextSetInterpolationQuality(_context, kCGInterpolationNone);
  DrawUpright(_context, image, [self all]);
  CGImageRelease(image);
  CGContextRelease(apart);
}

- (void)draw:(Parts *)parts
      matrix:(CGAffineTransform)matrix
          on:(CGContextRef)on
     drawing:(Drawing)drawing
        clip:(nullable Drawing)clip
        more:(nullable Drawing)more {
  BOOL isPicture = [parts[0] isEqualToString:@"i"];
  BOOL isColor = [parts[4] hasPrefix:@"#"];
  CGContextSetAlpha(on, NumberIn(parts[3]));
  if (parts[5].length > 0) {
    // `#color,blur,x,y`. It falls as far and is as soft however the canvas is turned, on the web and here. Only up is down.
    Parts *shadow = [parts[5] componentsSeparatedByString:@","];
    CGColorRef color = CreateColor(ColorIn(shadow[0]));
    CGContextSetShadowWithColor(on, CGSizeMake(NumberIn(shadow[2]), -NumberIn(shadow[3])), NumberIn(shadow[1]), color);
    CGColorRelease(color);
  }

  // What is made of several drawings, or cut out of one, throws one shadow and is as transparent as one.
  BOOL isLayered = !isColor || more != nil || (isPicture && parts[5].length > 0);
  if (isLayered) {
    CGContextBeginTransparencyLayer(on, NULL);
  }
  CGContextSaveGState(on);
  CGContextConcatCTM(on, matrix);
  if (isColor) {
    CGColorRef color = CreateColor(ColorIn(parts[4]));
    CGContextSetFillColorWithColor(on, color);
    CGContextSetStrokeColorWithColor(on, color);
    CGColorRelease(color);
    drawing(on);
  } else {
    clip(on);
    Parts *style = [parts[4] componentsSeparatedByString:@","];
    if ([style[0] isEqualToString:@"pattern"]) {
      PaintPattern(on, style);
    } else {
      PaintGradient(on, style);
    }
  }
  CGContextRestoreGState(on);
  if (more != nil) {
    CGContextSaveGState(on);
    CGContextConcatCTM(on, matrix);
    more(on);
    CGContextRestoreGState(on);
  }
  if (isLayered) {
    CGContextEndTransparencyLayer(on);
  }
}

// ---- Its pixels ------------------------------------------------------------------------------

/** `p;x;y;width;height;<base64>`: pixels as they are, four bytes each, whatever is there. */
- (void)putPixels:(Parts *)parts {
  NSInteger width = parts[3].integerValue;
  NSInteger height = parts[4].integerValue;
  NSData *bytes = [[NSData alloc] initWithBase64EncodedString:parts[5] options:NSDataBase64DecodingIgnoreUnknownCharacters];
  if (width <= 0 || height <= 0 || bytes.length < (NSUInteger)(width * height * 4)) {
    return;
  }
  CGDataProviderRef provider = CGDataProviderCreateWithCFData((__bridge CFDataRef)bytes);
  CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  CGImageRef image = CGImageCreate(width, height, 8, 32, width * 4, space, (uint32_t)kCGImageAlphaLast | (uint32_t)kCGBitmapByteOrder32Big, provider, NULL, false, kCGRenderingIntentDefault);
  CGContextSetBlendMode(_context, kCGBlendModeCopy);
  CGContextSetInterpolationQuality(_context, kCGInterpolationNone);
  CGContextSetShouldAntialias(_context, false);
  DrawUpright(_context, image, CGRectMake(parts[1].integerValue, parts[2].integerValue, width, height));
  CGImageRelease(image);
  CGColorSpaceRelease(space);
  CGDataProviderRelease(provider);
}

- (NSString *)pixelsAtX:(NSInteger)x y:(NSInteger)y width:(NSInteger)width height:(NSInteger)height {
  NSMutableData *bytes = [NSMutableData dataWithLength:MAX(0, width * height * 4)];
  const uint8_t *from = _context == NULL ? NULL : CGBitmapContextGetData(_context);
  if (from != NULL) {
    CGContextFlush(_context);
    uint8_t *to = bytes.mutableBytes;
    size_t row = CGBitmapContextGetBytesPerRow(_context);
    for (NSInteger down = MAX(0, y); down < MIN(_height, y + height); down++) {
      for (NSInteger across = MAX(0, x); across < MIN(_width, x + width); across++) {
        const uint8_t *pixel = from + down * row + across * 4;
        uint8_t *read = to + ((down - y) * width + across - x) * 4;
        uint32_t alpha = pixel[3];
        // The colours are kept as far as they are to be seen.
        for (int part = 0; part < 3 && alpha > 0; part++) {
          read[part] = MIN(255, (pixel[2 - part] * 255u + alpha / 2) / alpha);
        }
        read[3] = alpha;
      }
    }
  }
  return [bytes base64EncodedStringWithOptions:0];
}

- (NSString *)addressOfType:(NSString *)type quality:(double)quality {
  CGImageRef image = [self copyImage];
  if (image == NULL) {
    return @"data:,";
  }
  BOOL isJpeg = [type isEqualToString:@"image/jpeg"];
  if (isJpeg) {
    // It has nothing transparent, and what was is black on the web.
    CGContextRef sheet = [self createSheet];
    CGColorRef black = CreateColor((Rgba){0, 0, 0, 1});
    CGContextSetFillColorWithColor(sheet, black);
    CGColorRelease(black);
    CGContextFillRect(sheet, [self all]);
    DrawUpright(sheet, image, [self all]);
    CGImageRelease(image);
    image = CGBitmapContextCreateImage(sheet);
    CGContextRelease(sheet);
  }

  NSMutableData *bytes = [NSMutableData data];
  CGImageDestinationRef file = CGImageDestinationCreateWithData((__bridge CFMutableDataRef)bytes, isJpeg ? CFSTR("public.jpeg") : CFSTR("public.png"), 1, NULL);
  BOOL isGiven = quality >= 0 && quality <= 1;
  CGImageDestinationAddImage(file, image, (__bridge CFDictionaryRef) @{
    (__bridge NSString *)kCGImageDestinationLossyCompressionQuality : @(isGiven ? quality : 0.92),
  });
  CGImageDestinationFinalize(file);
  CFRelease(file);
  CGImageRelease(image);
  return [NSString stringWithFormat:@"data:%@;base64,%@", isJpeg ? type : @"image/png", [bytes base64EncodedStringWithOptions:0]];
}

+ (NSDictionary<NSString *, NSNumber *> *)sizeOf:(NSString *)text font:(UIFont *)font {
  CTLineRef line = CreateLine(text, font);
  CGFloat width = CTLineGetTypographicBounds(line, NULL, NULL, NULL);
  CFRelease(line);
  return @{ @"width" : @(width), @"ascent" : @(font.ascender), @"descent" : @(-font.descender) };
}

@end

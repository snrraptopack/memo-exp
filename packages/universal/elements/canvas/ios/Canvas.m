#import "Canvas.h"
#import "CanvasPicture.h"
#import "Letters.h"
#import "Mask.h"
#import "PictureStore.h"
#import "Spoken.h"
#import "Words.h"

#import <Lynx/LynxBackgroundManager.h>
#import <Lynx/LynxUIContext.h>
#import <Lynx/LynxUIMethodProcessor.h>
#import <Lynx/LynxUIView.h>

/** What Lynx calls for the style in each of its elements, and does not name in its headers. */
@interface LynxUI (ImageRendering)
- (void)setImageRendering:(NSInteger)rendering requestReset:(BOOL)requestReset;
@end

// ---- The view --------------------------------------------------------------------------------

/** Shows a picture in the element's box, within its border and its padding, however large the CSS makes that. */
@interface AuwlaCanvasView : UIView <CanvasView>
/** How far the picture is from each side of the box. */
@property(nonatomic) UIEdgeInsets inside;
/** `image-rendering: pixelated` and `crisp-edges`: the squares of a small picture made large stay squares. */
@property(nonatomic) BOOL showsSquares;
@end

@implementation AuwlaCanvasView {
  CALayer *_picture;
}

- (instancetype)initWithFrame:(CGRect)frame {
  self = [super initWithFrame:frame];
  if (self) {
    self.clipsToBounds = YES;
    _picture = [CALayer layer];
    // Fills the box, also with another shape than its own.
    _picture.contentsGravity = kCAGravityResize;
    // Without these the iPhone would fade from each picture to the next, and slide to another size.
    _picture.actions = @{ @"contents" : NSNull.null, @"bounds" : NSNull.null, @"position" : NSNull.null };
    [self.layer addSublayer:_picture];
  }
  return self;
}

- (void)show:(nullable CGImageRef)image {
  _picture.contents = (__bridge id)image;
}

- (void)setInside:(UIEdgeInsets)inside {
  _inside = inside;
  [self setNeedsLayout];
}

- (void)setShowsSquares:(BOOL)showsSquares {
  _showsSquares = showsSquares;
  _picture.magnificationFilter = showsSquares ? kCAFilterNearest : kCAFilterLinear;
  _picture.minificationFilter = _picture.magnificationFilter;
}

- (void)layoutSubviews {
  [super layoutSubviews];
  _picture.frame = UIEdgeInsetsInsetRect(self.bounds, self.inside);
}

@end

// ---- The element -----------------------------------------------------------------------------

/** The pictures of all canvases, by the names that the page gives them. */
static NSMutableDictionary<NSString *, CanvasPicture *> *Pictures(void) {
  static NSMutableDictionary<NSString *, CanvasPicture *> *all;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    all = [NSMutableDictionary dictionary];
  });
  return all;
}

/**
 * Shows the picture whose name is its `board`.
 *
 * One of them on each page is the workshop, which nobody sees. The page has it draw what was painted on any canvas, as lines
 * of text, and asks it for what is there (`elements/canvas/phone-board.ts`): Lynx calls the methods of an element only while
 * that is on the page, and a canvas need not be.
 */
@interface AuwlaCanvas : LynxUIView
@property(nonatomic, strong, nullable) Spoken *spoken;
@end

@implementation AuwlaCanvas {
  /** The names this was asked about, as the workshop. They go with it. */
  NSMutableSet<NSString *> *_asked;
}

MASK
SPOKEN

- (UIView *)createView {
  return [[AuwlaCanvasView alloc] initWithFrame:CGRectZero];
}

- (AuwlaCanvasView *)canvasView {
  return (AuwlaCanvasView *)self.view;
}

- (void)dealloc {
  NSArray<NSString *> *asked = _asked.allObjects;
  if (asked.count > 0) {
    dispatch_async(dispatch_get_main_queue(), ^{
      [Pictures() removeObjectsForKeys:asked];
    });
  }
}

LYNX_PROP_SETTER("board", setBoard, NSString *) {
  if (!requestReset && value.length > 0) {
    [[self pictureNamed:value] showIn:[self canvasView]];
  }
}

- (void)setImageRendering:(NSInteger)rendering requestReset:(BOOL)requestReset {
  [super setImageRendering:rendering requestReset:requestReset];
  // 0 is `auto`.
  [self canvasView].showsSquares = !requestReset && rendering != 0;
}

- (void)updateFrame:(CGRect)frame
            withPadding:(UIEdgeInsets)padding
                 border:(UIEdgeInsets)border
                 margin:(UIEdgeInsets)margin
    withLayoutAnimation:(BOOL)with {
  [super updateFrame:frame withPadding:padding border:border margin:margin withLayoutAnimation:with];
  [self canvasView].inside = UIEdgeInsetsMake(padding.top + border.top, padding.left + border.left, padding.bottom + border.bottom, padding.right + border.right);
}

- (CanvasPicture *)pictureNamed:(NSString *)name {
  CanvasPicture *picture = Pictures()[name];
  if (picture == nil) {
    __weak LynxUIContext *page = self.context;
    picture = [[CanvasPicture alloc] initWithFonts:^(NSString *families, CGFloat size, int weight, BOOL isItalic) {
      return [Words fontIn:families size:size weight:weight isItalic:isItalic page:page];
    }];
    Pictures()[name] = picture;
  }
  return picture;
}

// ---- What the page asks the workshop, which is answered before the page goes on ------------

/** The picture that is asked about, with all that was painted on it until now. */
- (CanvasPicture *)paintedFor:(NSDictionary *)question {
  NSString *name = question[@"canvas"];
  CanvasPicture *picture = [self pictureNamed:name];
  _asked = _asked ?: [NSMutableSet set];
  [_asked addObject:name];
  NSString *lines = question[@"draw"];
  if (lines.length > 0) {
    [picture draw:lines];
  }
  return picture;
}

LYNX_UI_METHOD(auwlaDraw) {
  [self paintedFor:params];
  callback(kUIMethodSuccess, @{});
}

/** The pixels in a part of it: `getImageData()`. */
LYNX_UI_METHOD(auwlaPixels) {
  NSString *pixels = [[self paintedFor:params] pixelsAtX:[params[@"x"] integerValue]
                                                       y:[params[@"y"] integerValue]
                                                   width:[params[@"width"] integerValue]
                                                  height:[params[@"height"] integerValue]];
  callback(kUIMethodSuccess, @{ @"pixels" : pixels });
}

/** All of it as a file: `toDataURL()`. */
LYNX_UI_METHOD(auwlaPicture) {
  NSString *address = [[self paintedFor:params] addressOfType:params[@"type"] quality:[params[@"quality"] doubleValue]];
  callback(kUIMethodSuccess, @{ @"address" : address });
}

/** Keep what is on it now, as a picture for any canvas to draw. */
LYNX_UI_METHOD(auwlaKeep) {
  CGImageRef image = [[self paintedFor:params] copyImage];
  if (image != NULL) {
    [PictureStore keepImage:image name:params[@"id"]];
    CGImageRelease(image);
  }
  callback(kUIMethodSuccess, @{});
}

/** The page has no use for these any more: canvases, and pictures that were kept. */
LYNX_UI_METHOD(auwlaForget) {
  for (NSString *name in params[@"names"]) {
    [Pictures() removeObjectForKey:name];
    [_asked removeObject:name];
    [PictureStore drop:name];
  }
  callback(kUIMethodSuccess, @{});
}

/** How large some words are: `measureText()`. */
LYNX_UI_METHOD(auwlaMeasure) {
  UIFont *font = [Words fontIn:params[@"families"]
                          size:[params[@"size"] doubleValue]
                        weight:[params[@"weight"] intValue]
                      isItalic:[params[@"italic"] boolValue]
                          page:self.context];
  callback(kUIMethodSuccess, [Letters sizeOf:params[@"text"] font:font]);
}

@end

@implementation Canvas

+ (void)addTo:(LynxConfig *)config {
  [config registerUI:AuwlaCanvas.class withName:@"auwla-canvas"];
}

@end

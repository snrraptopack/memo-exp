#import "WebPage.h"
#import "Mask.h"

#import <Lynx/LynxBackgroundManager.h>
#import <Lynx/LynxBackgroundUtils.h>
#import <XElement/LynxUIWebView.h>

/** Runs in each page once it is read. What the page says itself of its width is for a page of its own, and counts for nothing here. */
static NSString *const NAME_THE_WIDTH =
    @"{"
     "  const said = document.querySelector('meta[name=\"viewport\"]');"
     "  const width = said ?? document.createElement('meta');"
     "  width.name = 'viewport';"
     "  width.content = 'width=device-width, initial-scale=1';"
     "  if (said === null) (document.head ?? document.documentElement).append(width);"
     "}";

/** Lynx's own way to make the iPhone's browser, with that script in it. */
@interface WebPageMaker : NSObject <LynxWebViewLoaderProvider>
@property(nonatomic, strong) id<LynxWebViewLoaderProvider> lynx;
@end

@implementation WebPageMaker

/** What Lynx looks an element's browser up by, if the page names no other. */
static NSString *const USUAL = @"default";

/** Put it in the place of Lynx's, which is there once Lynx has started. */
+ (void)takeOver {
  NSMutableDictionary<NSString *, id<LynxWebViewLoaderProvider>> *makers = LynxWebViewService.sharedInstance.providers;
  id<LynxWebViewLoaderProvider> usual = makers[USUAL];
  if (usual != nil && ![(NSObject *)usual isKindOfClass:WebPageMaker.class]) {
    WebPageMaker *ours = [WebPageMaker new];
    ours.lynx = usual;
    makers[USUAL] = ours;
  }
}

- (id<LynxWebViewLoader>)createLynxWebViewLoaderWithDelegate:(id<LynxWebViewLoaderDelegate>)delegate {
  id<LynxWebViewLoader> loader = [self.lynx createLynxWebViewLoaderWithDelegate:delegate];
  WKUserScript *script = [[WKUserScript alloc] initWithSource:NAME_THE_WIDTH injectionTime:WKUserScriptInjectionTimeAtDocumentEnd forMainFrameOnly:YES];
  // The browser gives a copy of what it was made with, but this part of it is the one that it uses.
  [[loader getWebView].configuration.userContentController addUserScript:script];
  return loader;
}

@end

/**
 * Holds the browser within the element's border, its padding and its round corners. In Lynx's own view it fills the box to its
 * corners, over the border.
 */
@interface AuwlaWebPageView : UIView
@property(nonatomic) UIEdgeInsets inside;
/** The corners within the border, in this view. Nil for square ones. */
@property(nonatomic, copy, nullable) UIBezierPath *corners;
@end

@implementation AuwlaWebPageView

- (void)setInside:(UIEdgeInsets)inside {
  _inside = inside;
  [self setNeedsLayout];
}

- (void)setCorners:(UIBezierPath *)corners {
  _corners = [corners copy];
  [self setNeedsLayout];
}

- (void)layoutSubviews {
  [super layoutSubviews];
  for (UIView *page in self.subviews) {
    page.frame = UIEdgeInsetsInsetRect(self.bounds, self.inside);
    CAShapeLayer *shape = nil;
    if (self.corners != nil) {
      UIBezierPath *there = [self.corners copy];
      [there applyTransform:CGAffineTransformMakeTranslation(-self.inside.left, -self.inside.top)];
      shape = [CAShapeLayer layer];
      shape.path = there.CGPath;
    }
    page.layer.mask = shape;
  }
}

@end

// Not `SPOKEN`: that would take a page with a `title` for one thing, for what a web page has to say is not in views.
@interface AuwlaWebPage : LynxUIWebView
@end

@implementation AuwlaWebPage

MASK

- (UIView *)createView {
  // Lynx readies more than its view here.
  [super createView];
  return [AuwlaWebPageView new];
}

/** Lynx makes the browser here, the first time. */
- (void)onNodeReady {
  [WebPageMaker takeOver];
  [super onNodeReady];
  [self placePage];
}

- (void)updateFrame:(CGRect)frame
            withPadding:(UIEdgeInsets)padding
                 border:(UIEdgeInsets)border
                 margin:(UIEdgeInsets)margin
    withLayoutAnimation:(BOOL)with {
  [super updateFrame:frame withPadding:padding border:border margin:margin withLayoutAnimation:with];
  [self placePage];
}

- (void)placePage {
  AuwlaWebPageView *view = (AuwlaWebPageView *)self.view;
  UIEdgeInsets border = self.border;
  UIEdgeInsets padding = self.padding;
  view.inside = UIEdgeInsetsMake(border.top + padding.top, border.left + padding.left, border.bottom + padding.bottom, border.right + padding.right);

  LynxBackgroundManager *look = self.backgroundManager;
  CGPathRef path = [LynxBackgroundUtils createBezierPathWithRoundedRect:view.bounds borderRadii:look.borderRadius edgeInsets:look.borderWidth];
  view.corners = path == NULL || CGPathIsRect(path, NULL) ? nil : [UIBezierPath bezierPathWithCGPath:path];
  CGPathRelease(path);
}

@end

@implementation WebPage

+ (void)addTo:(LynxConfig *)config {
  [config registerUI:AuwlaWebPage.class withName:@"webview"];
}

@end

#import "WebPage.h"
#import "Mask.h"

#import <XElement/LynxUIWebView.h>

/** Runs in each page once it is read. One that says how wide it is stays as it is. */
static NSString *const NAME_THE_WIDTH =
    @"if (!document.querySelector('meta[name=\"viewport\"]')) {"
     "  const width = document.createElement('meta');"
     "  width.name = 'viewport';"
     "  width.content = 'width=device-width, initial-scale=1';"
     "  (document.head ?? document.documentElement).append(width);"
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

// Not `SPOKEN`: that would take a page with a `title` for one thing, for what a web page has to say is not in views.
@interface AuwlaWebPage : LynxUIWebView
@end

@implementation AuwlaWebPage

MASK

/** Lynx makes the browser here, the first time. */
- (void)onNodeReady {
  [WebPageMaker takeOver];
  [super onNodeReady];
}

@end

@implementation WebPage

+ (void)addTo:(LynxConfig *)config {
  [config registerUI:AuwlaWebPage.class withName:@"webview"];
}

@end

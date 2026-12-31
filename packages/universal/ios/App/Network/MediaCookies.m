#import "MediaCookies.h"

#import <SDWebImage/SDWebImage.h>

/** `request` with the cookies of the server that it goes to, and none that it had for another. */
static NSURLRequest *WithCookies(NSURLRequest *request) {
  id<SDWebImageDownloaderRequestModifier> modifier = SDWebImageDownloader.sharedDownloader.requestModifier;
  return [modifier modifiedRequestWithRequest:request] ?: request;
}

/** The loading of one picture. The iPhone hands the headers of a request on to wherever its server sends it. */
@interface PictureLoading : SDWebImageDownloaderOperation
@end

@implementation PictureLoading

- (void)URLSession:(NSURLSession *)session
                          task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response
                    newRequest:(NSURLRequest *)request
             completionHandler:(void (^)(NSURLRequest *_Nullable))completionHandler {
  completionHandler(WithCookies(request));
}

@end

@implementation MediaCookies

+ (void)askFor:(NSString *_Nullable (^)(NSURL *))header {
  SDWebImageDownloader *loader = SDWebImageDownloader.sharedDownloader;
  loader.config.operationClass = PictureLoading.class;
  loader.requestModifier = [SDWebImageDownloaderRequestModifier requestModifierWithBlock:^NSURLRequest *(NSURLRequest *request) {
    NSMutableURLRequest *changed = [request mutableCopy];
    changed.HTTPShouldHandleCookies = NO;
    [changed setValue:request.URL == nil ? nil : header(request.URL) forHTTPHeaderField:@"Cookie"];
    return changed;
  }];
}

@end

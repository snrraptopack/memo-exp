#import "Drawing.h"
#import "Letters.h"
#import "Mask.h"
#import "Spoken.h"
#import "Words.h"

#import <Lynx/LynxUIMethodProcessor.h>
#import <SDWebImage/SDWebImage.h>
#import <XElement/LynxUISVG.h>

/** `image` as Lynx draws one, by its pixels alone: the right way up, however the camera was held, and the first of several. */
static UIImage *StillAndUpright(UIImage *image) {
  UIImage *still = image.images.firstObject ?: image;
  if (still.imageOrientation == UIImageOrientationUp || still.size.width <= 0 || still.size.height <= 0) {
    return still;
  }
  UIGraphicsImageRendererFormat *format = [UIGraphicsImageRendererFormat new];
  format.scale = still.scale;
  UIGraphicsImageRenderer *renderer = [[UIGraphicsImageRenderer alloc] initWithSize:still.size format:format];
  return [renderer imageWithActions:^(UIGraphicsImageRendererContext *context) {
    [still drawInRect:CGRectMake(0, 0, still.size.width, still.size.height)];
  }];
}

@interface AuwlaDrawing : LynxUISVG
@property(nonatomic, strong, nullable) Spoken *spoken;
@end

@implementation AuwlaDrawing

MASK
SPOKEN

/** The outlines of some words, which the page puts into the drawing (`elements/svg/phone-words.ts`). */
LYNX_UI_METHOD(auwlaWords) {
  UIFont *font = [Words fontIn:params[@"families"]
                          size:[params[@"size"] doubleValue]
                        weight:[params[@"weight"] intValue]
                      isItalic:[params[@"italic"] boolValue]
                          page:self.context];
  callback(kUIMethodSuccess, [Letters outlinesOf:params[@"text"] font:font]);
}

/** Lynx keeps what this gives, and draws again with it. It is called where Lynx draws, beside the app's main thread. */
- (void)fetchSVGImage:(NSString *)url withSize:(CGSize)size complete:(LynxMediaResourceCompletionBlock)give {
  NSURL *address = [NSURL URLWithString:url];
  if (address == nil) {
    give(nil, [NSError errorWithDomain:NSURLErrorDomain code:NSURLErrorBadURL userInfo:nil]);
    return;
  }

  if ([address.scheme.lowercaseString isEqualToString:@"data"]) {
    NSData *file = [NSData dataWithContentsOfURL:address];
    UIImage *image = file == nil ? nil : [UIImage imageWithData:file];
    give(image == nil ? nil : StillAndUpright(image), image == nil ? [NSError errorWithDomain:NSURLErrorDomain code:NSURLErrorCannotDecodeContentData userInfo:nil] : nil);
    return;
  }

  [SDWebImageManager.sharedManager loadImageWithURL:address
                                           options:0
                                          progress:nil
                                         completed:^(UIImage *image, NSData *data, NSError *error, SDImageCacheType kept, BOOL isWhole, NSURL *from) {
                                           if (isWhole) {
                                             give(image == nil ? nil : StillAndUpright(image), error);
                                           }
                                         }];
}

@end

@implementation Drawing

+ (void)addTo:(LynxConfig *)config {
  [config registerUI:AuwlaDrawing.class withName:@"svg"];
}

@end

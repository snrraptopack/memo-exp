#import "PictureStore.h"

#import <ImageIO/ImageIO.h>

/** The most pixels a file is read into, as on Android. A photo of an iPhone has several times that. */
static const double MOST_PIXELS = 8000000;

/** How much memory the pixels read from files may take together. Those used longest ago go first. */
static const NSUInteger MOST_KEPT = 128 * 1024 * 1024;

@implementation StoredPicture

- (instancetype)initWithImage:(CGImageRef)image size:(CGSize)size {
  self = [super init];
  if (self) {
    _image = CGImageRetain(image);
    _size = size;
  }
  return self;
}

- (void)dealloc {
  CGImageRelease(_image);
}

@end

/** The picture in `file`, the right way up, however the camera was held. */
static StoredPicture *Read(NSData *file) {
  CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)file, NULL);
  if (source == NULL) {
    return nil;
  }
  NSDictionary *about = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, 0, NULL));
  double width = [about[(__bridge NSString *)kCGImagePropertyPixelWidth] doubleValue];
  double height = [about[(__bridge NSString *)kCGImagePropertyPixelHeight] doubleValue];
  if (width <= 0 || height <= 0) {
    CFRelease(source);
    return nil;
  }

  double scale = MIN(1, sqrt(MOST_PIXELS / (width * height)));
  // What the system calls a thumbnail is the whole picture where it may be as large. Only so does it turn a photo upright.
  CGImageRef image = CGImageSourceCreateThumbnailAtIndex(source, 0, (__bridge CFDictionaryRef) @{
    (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways : @YES,
    (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform : @YES,
    (__bridge NSString *)kCGImageSourceShouldCacheImmediately : @YES,
    (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize : @(ceil(MAX(width, height) * scale)),
  });
  CFRelease(source);
  if (image == NULL) {
    return nil;
  }

  // Five to eight are the ways to hold a camera on its side.
  BOOL isOnItsSide = [about[(__bridge NSString *)kCGImagePropertyOrientation] intValue] >= 5;
  StoredPicture *picture = [[StoredPicture alloc] initWithImage:image size:isOnItsSide ? CGSizeMake(height, width) : CGSizeMake(width, height)];
  CGImageRelease(image);
  return picture;
}

@implementation PictureStore

/** The files, by their names. */
static NSMutableDictionary<NSString *, NSData *> *files;
/** What was on a canvas, which nobody could read again. */
static NSMutableDictionary<NSString *, StoredPicture *> *own;
/** The pixels of the files, as long as there is the memory. */
static NSCache<NSString *, StoredPicture *> *pixels;

+ (void)initialize {
  if (self == PictureStore.class) {
    files = [NSMutableDictionary dictionary];
    own = [NSMutableDictionary dictionary];
    pixels = [NSCache new];
    pixels.totalCostLimit = MOST_KEPT;
  }
}

+ (void)remember:(StoredPicture *)picture name:(NSString *)name {
  [pixels setObject:picture forKey:name cost:CGImageGetBytesPerRow(picture.image) * CGImageGetHeight(picture.image)];
}

+ (nullable StoredPicture *)keepFile:(NSData *)file name:(NSString *)name {
  StoredPicture *picture = Read(file);
  if (picture != nil) {
    @synchronized(self) {
      files[name] = file;
      [self remember:picture name:name];
    }
  }
  return picture;
}

+ (void)keepImage:(CGImageRef)image name:(NSString *)name {
  CGSize size = CGSizeMake(CGImageGetWidth(image), CGImageGetHeight(image));
  @synchronized(self) {
    own[name] = [[StoredPicture alloc] initWithImage:image size:size];
  }
}

+ (nullable StoredPicture *)pictureNamed:(NSString *)name {
  @synchronized(self) {
    StoredPicture *picture = own[name] ?: [pixels objectForKey:name];
    if (picture == nil && files[name] != nil) {
      picture = Read(files[name]);
      if (picture != nil) {
        [self remember:picture name:name];
      }
    }
    return picture;
  }
}

+ (void)drop:(NSString *)name {
  @synchronized(self) {
    [files removeObjectForKey:name];
    [own removeObjectForKey:name];
    [pixels removeObjectForKey:name];
  }
}

@end

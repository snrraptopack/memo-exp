#import "Fields.h"
#import "Mask.h"

#import <Lynx/LynxPropsProcessor.h>
#import <XElement/LynxUIInput.h>
#import <XElement/LynxUITextArea.h>

/** Which letters the keyboard makes capitals by itself, for the web's `autocapitalize`. */
static UITextAutocapitalizationType CapitalsFor(NSString *value) {
  if ([value isEqualToString:@"none"] || [value isEqualToString:@"off"]) {
    return UITextAutocapitalizationTypeNone;
  }
  if ([value isEqualToString:@"words"]) {
    return UITextAutocapitalizationTypeWords;
  }
  if ([value isEqualToString:@"characters"]) {
    return UITextAutocapitalizationTypeAllCharacters;
  }
  // As a browser does it for any other word, and without one.
  return UITextAutocapitalizationTypeSentences;
}

/** What both fields have beside Lynx's. */
#define FIELD                                                       \
  MASK                                                              \
  LYNX_PROP_SETTER("autocapitalize", setCapitals, NSString *) {     \
    self.view.autocapitalizationType = CapitalsFor(value);          \
  }

/** `<input>`. */
@interface AuwlaInput : LynxUIInput
@end

@implementation AuwlaInput
FIELD
@end

/** `<textarea>`. */
@interface AuwlaTextArea : LynxUITextArea
@end

@implementation AuwlaTextArea
FIELD

/**
 * How large the field is by its text. Lynx 4.3.0 counts the padding in, and its layout then adds it again: a field of one line
 * with 11 points above and below was 22 too tall.
 */
- (CGSize)adjustViewSize:(CGSize)viewSize {
  CGSize size = [super adjustViewSize:viewSize];
  size.width = MAX(0, size.width - self.padding.left - self.padding.right);
  size.height = MAX(0, size.height - self.padding.top - self.padding.bottom);
  return size;
}
@end

@implementation Fields

+ (void)addTo:(LynxConfig *)config {
  [config registerUI:AuwlaInput.class withName:@"input"];
  [config registerUI:AuwlaTextArea.class withName:@"textarea"];
  // What measures them. Lynx does not look for its own once the field is drawn by ours.
  [config registerShadowNode:LynxUIInputShadowNode.class withName:@"input"];
  [config registerShadowNode:LynxUITextAreaShadowNode.class withName:@"textarea"];
}

@end

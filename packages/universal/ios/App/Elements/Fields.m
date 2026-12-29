#import "Fields.h"
#import "Mask.h"

#import <Lynx/LynxPropsProcessor.h>
#import <XElement/LynxUIInput.h>
#import <XElement/LynxUITextArea.h>

// ---- What the keyboard does by itself --------------------------------------------------------
//
// `FieldKeyboard.java` does the same on Android. Lynx has `autocorrect` and `spellcheck` itself, by other names. The page gives
// all of them in `elements/form/text-field.ts`.

/** Which letters the keyboard makes capitals by itself, for the web's `autocapitalize`, in a field of the web's `type`. */
static UITextAutocapitalizationType CapitalsFor(NSString *capitals, NSString *type) {
  // An address or a password has none, whatever it asks for.
  if ([@[ @"email", @"url", @"password" ] containsObject:type ?: @""]) {
    return UITextAutocapitalizationTypeNone;
  }
  if ([capitals isEqualToString:@"none"] || [capitals isEqualToString:@"off"]) {
    return UITextAutocapitalizationTypeNone;
  }
  if ([capitals isEqualToString:@"words"]) {
    return UITextAutocapitalizationTypeWords;
  }
  if ([capitals isEqualToString:@"characters"]) {
    return UITextAutocapitalizationTypeAllCharacters;
  }
  // As a browser does it for any other word, and without one.
  return UITextAutocapitalizationTypeSentences;
}

/** What Lynx calls for a field's `type`, and does not name in its headers. */
@interface LynxUIBaseInput (Type)
- (void)setType:(NSString *)type requestReset:(BOOL)requestReset;
@end

// ---- The fields ------------------------------------------------------------------------------

/** `<input>`. */
@interface AuwlaInput : LynxUIInput
@property(nonatomic, copy, nullable) NSString *type;
@property(nonatomic, copy, nullable) NSString *capitals;
@end

@implementation AuwlaInput
MASK

LYNX_PROP_SETTER("autocapitalize", setCapitals, NSString *) {
  self.capitals = value;
  self.view.autocapitalizationType = CapitalsFor(self.capitals, self.type);
}

- (void)setType:(NSString *)type requestReset:(BOOL)requestReset {
  [super setType:type requestReset:requestReset];
  self.type = type;
  self.view.autocapitalizationType = CapitalsFor(self.capitals, self.type);
  // Lynx has no keyboard for it.
  if ([type isEqualToString:@"url"]) {
    self.view.keyboardType = UIKeyboardTypeURL;
  }
}
@end

/** `<textarea>`. */
@interface AuwlaTextArea : LynxUITextArea
@end

@implementation AuwlaTextArea
MASK

LYNX_PROP_SETTER("autocapitalize", setCapitals, NSString *) {
  self.view.autocapitalizationType = CapitalsFor(value, nil);
}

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

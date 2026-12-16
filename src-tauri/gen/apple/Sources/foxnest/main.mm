#include "bindings/bindings.h"

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>

// Foxnest: enable the native iOS edge-swipe back gesture on the Tauri webview.
// wry creates WKWebView via initWithFrame:configuration: and leaves
// allowsBackForwardNavigationGestures at its default (NO). The frontend already
// mirrors article selection into history (readerHistory.ts) and listens for
// popstate, so enabling the gesture lets an edge swipe close the reader instead
// of getting stuck. Scoped to a single swizzle performed once at load time.
@interface WKWebView (FoxnestSwipeBack)
- (instancetype)foxnest_initWithFrame:(CGRect)frame configuration:(WKWebViewConfiguration *)configuration;
@end

@implementation WKWebView (FoxnestSwipeBack)
+ (void)load {
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    Method original = class_getInstanceMethod(self, @selector(initWithFrame:configuration:));
    Method swizzled = class_getInstanceMethod(self, @selector(foxnest_initWithFrame:configuration:));
    if (original && swizzled) {
      method_exchangeImplementations(original, swizzled);
    }
  });
}

- (instancetype)foxnest_initWithFrame:(CGRect)frame configuration:(WKWebViewConfiguration *)configuration {
  WKWebView *webView = [self foxnest_initWithFrame:frame configuration:configuration];
  webView.allowsBackForwardNavigationGestures = YES;
  return webView;
}
@end

int main(int argc, char * argv[]) {
  ffi::start_app();
  return 0;
}

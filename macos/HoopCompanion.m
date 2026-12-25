#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <WebKit/WebKit.h>

@interface WKWebView (HoopTransparent)
- (void)_setDrawsBackground:(BOOL)drawsBackground;
@end

@interface HoopDragView : NSView
@end

@implementation HoopDragView
- (BOOL)acceptsFirstMouse:(NSEvent *)event { return YES; }
- (void)mouseDown:(NSEvent *)event { [self.window performWindowDragWithEvent:event]; }
- (void)resetCursorRects { [self addCursorRect:self.bounds cursor:NSCursor.openHandCursor]; }
@end

@interface HoopPanel : NSPanel
@end
@implementation HoopPanel
- (BOOL)canBecomeKeyWindow { return YES; }
- (BOOL)canBecomeMainWindow { return NO; }
@end

@interface HoopAppDelegate : NSObject <NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply, WKNavigationDelegate>
@property(strong) NSPanel *window;
@property(strong) WKWebView *webView;
@property(strong) NSView *glassContainer;
@property(strong) HoopDragView *dragView;
@property(strong) NSTask *server;
@property(strong) NSMutableString *outputBuffer;
@property(copy) NSString *rootDir;
@property(copy) NSString *projectDir;
@property(copy) NSString *nodePath;
@property(strong) NSURL *serverURL;
@property(strong) NSStatusItem *statusItem;
@property(strong) NSMenuItem *pauseItem;
@property(strong) NSMenuItem *visibilityItem;
@property BOOL loadedHoop;
@property BOOL terminating;
@property BOOL needsSelection;
@end

@implementation HoopAppDelegate

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
  [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
  NSMenu *menu = [NSMenu new];
  NSMenuItem *applicationItem = [NSMenuItem new];
  NSMenu *applicationMenu = [NSMenu new];
  [applicationMenu addItemWithTitle:@"退出 Hoop" action:@selector(terminate:) keyEquivalent:@"q"];
  applicationItem.submenu = applicationMenu;
  [menu addItem:applicationItem];
  NSMenuItem *editItem = [NSMenuItem new];
  NSMenu *editMenu = [[NSMenu alloc] initWithTitle:@"编辑"];
  [editMenu addItemWithTitle:@"撤销" action:@selector(undo:) keyEquivalent:@"z"];
  [editMenu addItem:NSMenuItem.separatorItem];
  [editMenu addItemWithTitle:@"剪切" action:@selector(cut:) keyEquivalent:@"x"];
  [editMenu addItemWithTitle:@"复制" action:@selector(copy:) keyEquivalent:@"c"];
  [editMenu addItemWithTitle:@"粘贴" action:@selector(paste:) keyEquivalent:@"v"];
  [editMenu addItemWithTitle:@"全选" action:@selector(selectAll:) keyEquivalent:@"a"];
  editItem.submenu = editMenu; [menu addItem:editItem];
  NSApp.mainMenu = menu;
  self.rootDir = [self option:@"--root"] ?: [NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:@"hoop"];
  self.nodePath = [self option:@"--node"] ?: [NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:@"node"];
  NSString *savedProject = [NSUserDefaults.standardUserDefaults stringForKey:@"HoopSelectedProject"];
  NSString *initialProject = [self option:@"--project"] ?: savedProject;
  self.needsSelection = !(initialProject.length && [NSFileManager.defaultManager fileExistsAtPath:initialProject]);
  self.projectDir = initialProject.length && [NSFileManager.defaultManager fileExistsAtPath:initialProject] ? initialProject : NSHomeDirectory();
  [self makeStatusItem];
  [self makeWindow];
  [self startServer];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender { return NO; }

- (void)applicationWillTerminate:(NSNotification *)notification {
  self.terminating = YES;
  [self.server terminate];
}

- (BOOL)windowShouldClose:(NSWindow *)sender {
  [sender orderOut:nil];
  self.visibilityItem.title = @"显示 Hoop";
  return NO;
}

- (void)makeStatusItem {
  self.statusItem = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
  self.statusItem.button.image = [NSImage imageWithSystemSymbolName:@"circle.dotted.circle" accessibilityDescription:@"Hoop"];
  self.statusItem.button.toolTip = @"Hoop · 正在启动";
  NSMenu *menu = [NSMenu new];
  self.visibilityItem = [menu addItemWithTitle:@"隐藏小窗" action:@selector(toggleVisibility:) keyEquivalent:@""];
  [menu addItemWithTitle:@"设置…" action:@selector(openSettings:) keyEquivalent:@","];
  self.pauseItem = [menu addItemWithTitle:@"暂停观察" action:@selector(toggleObservation:) keyEquivalent:@""];
  [menu addItem:NSMenuItem.separatorItem];
  [menu addItemWithTitle:@"退出 Hoop" action:@selector(terminate:) keyEquivalent:@"q"];
  self.statusItem.menu = menu;
}

- (void)toggleVisibility:(id)sender {
  if (self.window.visible) [self.window orderOut:nil]; else [self.window orderFront:nil];
  self.visibilityItem.title = self.window.visible ? @"隐藏小窗" : @"显示 Hoop";
}

- (void)openSettings:(id)sender {
  [self.window orderFront:nil];
  self.visibilityItem.title = @"隐藏小窗";
  [self.webView evaluateJavaScript:@"window.hoopNativeAction?.('settings')" completionHandler:nil];
}

- (void)toggleObservation:(id)sender {
  [self.webView evaluateJavaScript:@"window.hoopNativeAction?.('pause')" completionHandler:nil];
}

- (void)windowDidMove:(NSNotification *)notification {
  [NSUserDefaults.standardUserDefaults setObject:NSStringFromPoint(NSMakePoint(NSMaxX(self.window.frame), NSMaxY(self.window.frame))) forKey:@"HoopTopRight"];
}

- (void)makeWindow {
  NSSize size = NSMakeSize(280, 76);
  self.window = [[HoopPanel alloc]
    initWithContentRect:NSMakeRect(0, 0, size.width, size.height)
    styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskFullSizeContentView | NSWindowStyleMaskNonactivatingPanel
    backing:NSBackingStoreBuffered
    defer:NO];
  self.window.title = @"Hoop";
  self.window.backgroundColor = NSColor.clearColor;
  self.window.opaque = NO;
  self.window.hasShadow = NO;
  self.window.movableByWindowBackground = YES;
  self.window.floatingPanel = YES;
  self.window.level = NSFloatingWindowLevel;
  self.window.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary;
  self.window.minSize = NSMakeSize(280, 76);
  self.window.delegate = self;

  NSView *rootView = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, size.width, size.height)];
  rootView.autoresizesSubviews = YES;
  rootView.wantsLayer = YES;
  rootView.layer.backgroundColor = NSColor.clearColor.CGColor;
  NSRect glassFrame = NSInsetRect(rootView.bounds, 8, 8);

  WKWebViewConfiguration *configuration = [WKWebViewConfiguration new];
  configuration.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
  [configuration.userContentController addScriptMessageHandler:self name:@"projectPicker"];
  [configuration.userContentController addScriptMessageHandler:self name:@"resize"];
  [configuration.userContentController addScriptMessageHandler:self name:@"quit"];
  [configuration.userContentController addScriptMessageHandler:self name:@"projectSelected"];
  [configuration.userContentController addScriptMessageHandler:self name:@"status"];
  [configuration.userContentController addScriptMessageHandler:self name:@"restart"];
  [configuration.userContentController addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:@"clipboard"];
  self.webView = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, glassFrame.size.width, glassFrame.size.height) configuration:configuration];
  self.webView.navigationDelegate = self;
  self.webView.underPageBackgroundColor = NSColor.clearColor;
  if ([self.webView respondsToSelector:@selector(_setDrawsBackground:)]) {
    [self.webView _setDrawsBackground:NO];
  }
  self.webView.wantsLayer = YES;
  self.webView.layer.backgroundColor = NSColor.clearColor.CGColor;
  self.webView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  CGFloat initialCornerRadius = 18.0;
  NSView *glassContainer = nil;
#if defined(__MAC_26_0) && __MAC_OS_X_VERSION_MAX_ALLOWED >= __MAC_26_0
  if (@available(macOS 26.0, *)) {
    NSGlassEffectView *glassView = [[NSGlassEffectView alloc] initWithFrame:glassFrame];
    glassView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    glassView.cornerRadius = initialCornerRadius;
    glassView.style = NSGlassEffectViewStyleRegular;
    self.webView.frame = glassView.bounds;
    glassView.contentView = self.webView;
    glassContainer = glassView;
  }
#endif
  if (!glassContainer) {
    NSVisualEffectView *visualEffectView = [[NSVisualEffectView alloc] initWithFrame:glassFrame];
    visualEffectView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    visualEffectView.material = NSVisualEffectMaterialHUDWindow;
    visualEffectView.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    visualEffectView.state = NSVisualEffectStateActive;
    visualEffectView.wantsLayer = YES;
    visualEffectView.layer.cornerRadius = initialCornerRadius;
    visualEffectView.layer.masksToBounds = YES;
    if (@available(macOS 10.15, *)) {
      visualEffectView.layer.cornerCurve = kCACornerCurveContinuous;
    }
    self.webView.frame = visualEffectView.bounds;
    [visualEffectView addSubview:self.webView];
    glassContainer = visualEffectView;
  }
  self.glassContainer = glassContainer;
  [rootView addSubview:glassContainer];
  HoopDragView *dragView = [[HoopDragView alloc] initWithFrame:NSMakeRect(
    NSMinX(glassFrame), NSMaxY(glassFrame) - 8, glassFrame.size.width, 8)];
  dragView.autoresizingMask = NSViewWidthSizable | NSViewMinYMargin;
  self.dragView = dragView;
  [rootView addSubview:dragView positioned:NSWindowAbove relativeTo:glassContainer];
  self.window.contentView = rootView;

  [self showLoadingState];
  NSString *savedPosition = [NSUserDefaults.standardUserDefaults stringForKey:@"HoopTopRight"];
  NSPoint topRight = savedPosition ? NSPointFromString(savedPosition) : NSZeroPoint;
  BOOL restored = NO;
  for (NSScreen *screen in NSScreen.screens) {
    if (savedPosition && NSPointInRect(NSMakePoint(topRight.x - 1, topRight.y - 1), screen.visibleFrame)) {
      [self.window setFrameTopLeftPoint:NSMakePoint(MAX(NSMinX(screen.visibleFrame), topRight.x - size.width), topRight.y)];
      restored = YES; break;
    }
  }
  if (!restored) [self placeAtTopRight:self.window];
  [self.window orderFront:nil];
}

- (void)applyCornerRadius:(CGFloat)cornerRadius animated:(BOOL)animated {
#if defined(__MAC_26_0) && __MAC_OS_X_VERSION_MAX_ALLOWED >= __MAC_26_0
  if (@available(macOS 26.0, *)) {
    if ([self.glassContainer isKindOfClass:NSGlassEffectView.class]) {
      NSGlassEffectView *glassView = (NSGlassEffectView *)self.glassContainer;
      if (animated) {
        glassView.animator.cornerRadius = cornerRadius;
      } else {
        glassView.cornerRadius = cornerRadius;
      }
      return;
    }
  }
#endif
  if (!self.glassContainer.layer) return;
  if (!animated) {
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    self.glassContainer.layer.cornerRadius = cornerRadius;
    [CATransaction commit];
  } else {
    self.glassContainer.layer.cornerRadius = cornerRadius;
  }
}

- (void)placeAtTopRight:(NSWindow *)window {
  NSPoint pointer = NSEvent.mouseLocation;
  NSScreen *screen = NSScreen.mainScreen;
  for (NSScreen *candidate in NSScreen.screens) {
    if (NSPointInRect(pointer, candidate.frame)) {
      screen = candidate;
      break;
    }
  }
  if (!screen) return;
  NSRect visible = screen.visibleFrame;
  NSRect frame = window.frame;
  [window setFrameOrigin:NSMakePoint(NSMaxX(visible) - frame.size.width - 22, NSMaxY(visible) - frame.size.height - 22)];
}

- (void)showLoadingState {
  [self.webView loadHTMLString:@"<!doctype html><meta name='color-scheme' content='light dark'><style>body{margin:0;padding:18px;background:transparent;color:CanvasText;font:12px -apple-system}</style>正在启动 Hoop…" baseURL:nil];
}

- (NSString *)option:(NSString *)name {
  NSArray<NSString *> *arguments = NSProcessInfo.processInfo.arguments;
  NSUInteger index = [arguments indexOfObject:name];
  if (index == NSNotFound || index + 1 >= arguments.count) return nil;
  return arguments[index + 1];
}

- (void)startServer {
  self.loadedHoop = NO;
  self.outputBuffer = [NSMutableString string];
  self.server = [NSTask new];
  NSPipe *output = [NSPipe pipe];
  self.server.executableURL = [NSURL fileURLWithPath:self.nodePath];
  NSMutableArray *arguments = [NSMutableArray arrayWithArray:@[[self.rootDir stringByAppendingPathComponent:@"bin/hoop.mjs"], @"serve", @"--port", @"0", @"--no-open", @"--project", self.projectDir]];
  if (self.needsSelection) [arguments addObject:@"--setup"];
  self.server.arguments = arguments;
  self.server.currentDirectoryURL = [NSURL fileURLWithPath:self.rootDir];
  self.server.standardOutput = output;
  self.server.standardError = output;

  __weak typeof(self) weakSelf = self;
  output.fileHandleForReading.readabilityHandler = ^(NSFileHandle *handle) {
    NSData *data = handle.availableData;
    if (data.length == 0) return;
    NSString *chunk = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    if (!chunk) return;
    dispatch_async(dispatch_get_main_queue(), ^{ [weakSelf consume:chunk]; });
  };
  self.server.terminationHandler = ^(NSTask *task) {
    dispatch_async(dispatch_get_main_queue(), ^{
      HoopAppDelegate *self = weakSelf;
      if (!self || self.terminating || task != self.server) return;
      [self showFailure:[NSString stringWithFormat:@"Hoop 服务已停止（%d）。", task.terminationStatus]];
    });
  };

  NSError *error = nil;
  if (![self.server launchAndReturnError:&error]) [self showFailure:error.localizedDescription];
}

- (void)userContentController:(WKUserContentController *)userContentController didReceiveScriptMessage:(WKScriptMessage *)message {
  BOOL local = message.frameInfo.mainFrame && [message.frameInfo.securityOrigin.host isEqualToString:@"127.0.0.1"] && message.frameInfo.securityOrigin.port == self.serverURL.port.integerValue;
  if ([message.name isEqualToString:@"restart"] && !self.server.running) { [self showLoadingState]; [self startServer]; return; }
  if (!local) return;
  if ([message.name isEqualToString:@"quit"]) { [NSApp terminate:nil]; return; }
  if ([message.name isEqualToString:@"projectSelected"]) {
    if (![message.body isKindOfClass:NSString.class]) return;
    self.projectDir = message.body;
    self.needsSelection = NO;
    [NSUserDefaults.standardUserDefaults setObject:self.projectDir forKey:@"HoopSelectedProject"];
    return;
  }
  if ([message.name isEqualToString:@"status"]) {
    if (![message.body isKindOfClass:NSDictionary.class]) return;
    self.statusItem.button.toolTip = [@"Hoop · " stringByAppendingString:message.body[@"title"] ?: @""];
    self.statusItem.button.title = [message.body[@"attention"] boolValue] ? @" ·" : @"";
    self.pauseItem.title = [message.body[@"observing"] boolValue] ? @"暂停观察" : @"继续观察";
    return;
  }
  if ([message.name isEqualToString:@"resize"]) {
    if (![message.body isKindOfClass:NSDictionary.class]) return;
    CGFloat height = [message.body[@"height"] doubleValue] + 16;
    CGFloat width = MAX(280, MIN(400, [message.body[@"width"] doubleValue] + 16));
    NSNumber *radiusValue = [message.body[@"cornerRadius"] isKindOfClass:NSNumber.class] ? message.body[@"cornerRadius"] : nil;
    CGFloat cornerRadius = radiusValue ? MAX(0.0, MIN(32.0, radiusValue.doubleValue)) : 18.0;
    BOOL reduceMotion = [message.body[@"reducedMotion"] boolValue] || NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
    NSRect frame = self.window.frame;
    NSScreen *screen = self.window.screen ?: NSScreen.mainScreen;
    NSRect visible = screen ? screen.visibleFrame : frame;
    height = MAX(76, MIN(676, height));
    if (screen) {
      height = MIN(height, visible.size.height - 40);
    }
    frame.origin.y += frame.size.height - height;
    frame.origin.x += frame.size.width - width;
    frame.size.width = width;
    frame.size.height = height;
    if (screen) {
      frame.origin.x = MAX(NSMinX(visible), MIN(frame.origin.x, NSMaxX(visible) - width));
      frame.origin.y = MAX(NSMinY(visible), MIN(frame.origin.y, NSMaxY(visible) - height));
    }
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext *context) {
      context.allowsImplicitAnimation = !reduceMotion;
      context.duration = reduceMotion ? 0.0 : 0.28;
      if (!reduceMotion) {
        context.timingFunction = [CAMediaTimingFunction functionWithControlPoints:0.22f :1.0f :0.36f :1.0f];
      }
      if (reduceMotion) {
        [self.window setFrame:frame display:YES animate:NO];
      } else {
        [self.window.animator setFrame:frame display:YES];
      }
      [self applyCornerRadius:cornerRadius animated:!reduceMotion];
    } completionHandler:nil];
    return;
  }
  if (![message.name isEqualToString:@"projectPicker"]) return;
  NSOpenPanel *panel = [NSOpenPanel openPanel];
  panel.title = @"选择 Hoop 要观察的项目";
  panel.prompt = @"选择项目";
  panel.canChooseFiles = NO;
  panel.canChooseDirectories = YES;
  panel.allowsMultipleSelection = NO;
  panel.directoryURL = [NSURL fileURLWithPath:self.projectDir];
  __weak typeof(self) weakSelf = self;
  [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
    if (result != NSModalResponseOK || !panel.URL.path.length) return;
    HoopAppDelegate *self = weakSelf;
    if (!self) return;
    NSData *data = [NSJSONSerialization dataWithJSONObject:@[panel.URL.path] options:0 error:nil];
    NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    [self.webView evaluateJavaScript:[NSString stringWithFormat:@"window.hoopChooseProject(%@[0])", json] completionHandler:nil];
  }];
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message replyHandler:(void (^)(id, NSString *))replyHandler {
  if (!message.frameInfo.mainFrame || ![message.frameInfo.securityOrigin.host isEqualToString:@"127.0.0.1"] || message.frameInfo.securityOrigin.port != self.serverURL.port.integerValue || ![message.body isKindOfClass:NSString.class] || [message.body length] > 4000) {
    replyHandler(nil, @"无法复制这段内容。"); return;
  }
  [NSPasteboard.generalPasteboard clearContents];
  BOOL copied = [NSPasteboard.generalPasteboard setString:message.body forType:NSPasteboardTypeString];
  replyHandler(copied ? @YES : nil, copied ? nil : @"剪贴板不可用。");
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
  NSURL *url = action.request.URL;
  BOOL local = [url.host isEqualToString:self.serverURL.host] && [url.port isEqualToNumber:self.serverURL.port] && [url.scheme isEqualToString:@"http"];
  if (local || [url.absoluteString isEqualToString:@"about:blank"]) { decisionHandler(WKNavigationActionPolicyAllow); return; }
  if (action.navigationType == WKNavigationTypeLinkActivated && [url.scheme isEqualToString:@"https"]) [NSWorkspace.sharedWorkspace openURL:url];
  decisionHandler(WKNavigationActionPolicyCancel);
}

- (void)consume:(NSString *)chunk {
  [self.outputBuffer appendString:chunk];
  NSArray<NSString *> *lines = [self.outputBuffer componentsSeparatedByString:@"\n"];
  self.outputBuffer = [NSMutableString stringWithString:lines.lastObject ?: @""];
  for (NSUInteger index = 0; index + 1 < lines.count; index++) {
    NSString *value = [lines[index] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (self.loadedHoop || ![value hasPrefix:@"http://"]) continue;
    NSURL *url = [NSURL URLWithString:[value stringByAppendingString:@"?native=1"]];
    if (![url.host isEqualToString:@"127.0.0.1"] || !url.port) continue;
    self.serverURL = url;
    self.loadedHoop = YES;
    [self.webView loadRequest:[NSURLRequest requestWithURL:url]];
  }
}

- (void)showFailure:(NSString *)message {
  NSString *escaped = [[[message stringByReplacingOccurrencesOfString:@"&" withString:@"&amp;"]
    stringByReplacingOccurrencesOfString:@"<" withString:@"&lt;"]
    stringByReplacingOccurrencesOfString:@">" withString:@"&gt;"];
  NSRect frame = self.window.frame; frame.origin.y += frame.size.height - 220; frame.size.height = 220; [self.window setFrame:frame display:YES];
  NSString *html = [NSString stringWithFormat:@"<!doctype html><meta name='color-scheme' content='light dark'><style>body{margin:0;padding:24px;background:transparent;color:CanvasText;font:13px -apple-system}strong{display:block;margin-bottom:8px}p{opacity:.7;line-height:1.6}button{padding:8px 14px;font:inherit;cursor:pointer}</style><strong>Hoop 服务已停止</strong><p>%@</p><button onclick=\"window.webkit.messageHandlers.restart.postMessage({})\">重新连接</button>", escaped];
  [self.webView loadHTMLString:html baseURL:nil];
}

@end

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    NSApplication *app = NSApplication.sharedApplication;
    HoopAppDelegate *delegate = [HoopAppDelegate new];
    app.delegate = delegate;
    [app run];
  }
  return 0;
}

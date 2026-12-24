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
@property(strong) NSView *surfaceView;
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
@property BOOL topDocked;
@property BOOL programmaticMove;
@property CGFloat currentCornerRadius;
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
  self.topDocked = YES;
  self.currentCornerRadius = 20.0;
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
  if (self.programmaticMove) return;
  NSScreen *screen = self.window.screen ?: NSScreen.mainScreen;
  if (screen) {
    CGFloat distanceFromTop = fabs(NSMaxY(screen.frame) - NSMaxY(self.window.frame));
    if (distanceFromTop <= 18.0) {
      self.topDocked = YES;
      [NSUserDefaults.standardUserDefaults removeObjectForKey:@"HoopTopRight"];
      [self applyNotchCornerMask:self.currentCornerRadius topDocked:YES];
      return;
    }
  }
  self.topDocked = NO;
  [self applyNotchCornerMask:self.currentCornerRadius topDocked:NO];
  [NSUserDefaults.standardUserDefaults setObject:NSStringFromPoint(NSMakePoint(NSMaxX(self.window.frame), NSMaxY(self.window.frame))) forKey:@"HoopTopRight"];
}

- (void)applyNotchCornerMask:(CGFloat)radius topDocked:(BOOL)docked {
  self.currentCornerRadius = radius;
  if (!self.surfaceView) return;
  self.surfaceView.wantsLayer = YES;
  self.surfaceView.layer.masksToBounds = YES;
  self.surfaceView.layer.cornerRadius = radius;
  self.surfaceView.layer.maskedCorners = docked
    ? (kCALayerMinXMinYCorner | kCALayerMaxXMinYCorner)
    : (kCALayerMinXMinYCorner | kCALayerMaxXMinYCorner | kCALayerMinXMaxYCorner | kCALayerMaxXMaxYCorner);
  if ([self.surfaceView respondsToSelector:@selector(setCornerRadius:)]) {
    [(id)self.surfaceView setCornerRadius:radius];
  }
}

- (void)makeWindow {
  NSSize size = NSMakeSize(210, 34);
  self.window = [[HoopPanel alloc]
    initWithContentRect:NSMakeRect(0, 0, size.width, size.height)
    styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskFullSizeContentView | NSWindowStyleMaskNonactivatingPanel
    backing:NSBackingStoreBuffered
    defer:NO];
  self.window.title = @"Hoop";
  self.window.backgroundColor = NSColor.clearColor;
  self.window.opaque = NO;
  self.window.hasShadow = YES;
  self.window.movableByWindowBackground = YES;
  self.window.floatingPanel = YES;
  self.window.level = NSStatusWindowLevel;
  self.window.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary | NSWindowCollectionBehaviorStationary;
  self.window.minSize = NSMakeSize(192, 34);
  self.window.delegate = self;

  NSView *rootView = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, size.width, size.height)];
  rootView.wantsLayer = YES;
  rootView.layer.backgroundColor = NSColor.clearColor.CGColor;
  NSRect surfaceFrame = rootView.bounds;

  WKWebViewConfiguration *configuration = [WKWebViewConfiguration new];
  configuration.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
  [configuration.userContentController addScriptMessageHandler:self name:@"projectPicker"];
  [configuration.userContentController addScriptMessageHandler:self name:@"resize"];
  [configuration.userContentController addScriptMessageHandler:self name:@"quit"];
  [configuration.userContentController addScriptMessageHandler:self name:@"projectSelected"];
  [configuration.userContentController addScriptMessageHandler:self name:@"status"];
  [configuration.userContentController addScriptMessageHandler:self name:@"restart"];
  [configuration.userContentController addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:@"clipboard"];
  self.webView = [[WKWebView alloc] initWithFrame:surfaceFrame configuration:configuration];
  self.webView.navigationDelegate = self;
  self.webView.underPageBackgroundColor = NSColor.clearColor;
  if ([self.webView respondsToSelector:@selector(_setDrawsBackground:)]) {
    [self.webView _setDrawsBackground:NO];
  }
  self.webView.wantsLayer = YES;
  self.webView.layer.backgroundColor = NSColor.clearColor.CGColor;
  self.webView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;

  Class glassClass = NSClassFromString(@"NSGlassEffectView");
  if (glassClass) {
    NSGlassEffectView *glassView = [[glassClass alloc] initWithFrame:surfaceFrame];
    glassView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    glassView.cornerRadius = self.currentCornerRadius;
    glassView.style = NSGlassEffectViewStyleRegular;
    self.webView.frame = glassView.bounds;
    glassView.contentView = self.webView;
    self.surfaceView = glassView;
  } else {
    NSVisualEffectView *effectView = [[NSVisualEffectView alloc] initWithFrame:surfaceFrame];
    effectView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    effectView.material = NSVisualEffectMaterialHUDWindow;
    effectView.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    effectView.state = NSVisualEffectStateActive;
    effectView.appearance = [NSAppearance appearanceNamed:NSAppearanceNameVibrantDark];
    self.webView.frame = effectView.bounds;
    [effectView addSubview:self.webView];
    self.surfaceView = effectView;
  }

  [self applyNotchCornerMask:self.currentCornerRadius topDocked:YES];
  [rootView addSubview:self.surfaceView];

  HoopDragView *dragView = [[HoopDragView alloc] initWithFrame:NSMakeRect(
    NSMinX(surfaceFrame), NSMaxY(surfaceFrame) - 6, surfaceFrame.size.width, 6)];
  dragView.autoresizingMask = NSViewWidthSizable | NSViewMinYMargin;
  [rootView addSubview:dragView positioned:NSWindowAbove relativeTo:self.surfaceView];
  self.window.contentView = rootView;

  [self showLoadingState];
  [self placeAtTopNotch:self.window];
  [self.window orderFront:nil];
}

- (NSScreen *)activeScreen {
  NSPoint pointer = NSEvent.mouseLocation;
  NSScreen *screen = NSScreen.mainScreen;
  for (NSScreen *candidate in NSScreen.screens) {
    if (NSPointInRect(pointer, candidate.frame)) {
      screen = candidate;
      break;
    }
  }
  return screen;
}

- (void)placeAtTopNotch:(NSWindow *)window {
  NSScreen *screen = [self activeScreen];
  if (!screen) return;
  NSRect full = screen.frame;
  NSRect frame = window.frame;
  CGFloat x = round(NSMidX(full) - frame.size.width / 2.0);
  CGFloat y = NSMaxY(full) - frame.size.height;
  self.programmaticMove = YES;
  [window setFrameOrigin:NSMakePoint(x, y)];
  self.programmaticMove = NO;
  self.topDocked = YES;
}

- (void)showLoadingState {
  [self.webView loadHTMLString:@"<!doctype html><meta name='color-scheme' content='dark'><style>body{margin:0;height:34px;display:flex;align-items:center;justify-content:center;background:rgba(10,10,12,0.94);color:rgba(235,235,245,0.72);font:12px -apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif}</style>正在启动 Hoop…" baseURL:nil];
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
    CGFloat width = MAX(192.0, MIN(440.0, [message.body[@"width"] doubleValue]));
    CGFloat height = MAX(34.0, MIN(660.0, [message.body[@"height"] doubleValue]));
    CGFloat cornerRadius = message.body[@"cornerRadius"] ? [message.body[@"cornerRadius"] doubleValue] : 20.0;
    BOOL requestedDocked = message.body[@"topDocked"] ? [message.body[@"topDocked"] boolValue] : self.topDocked;
    BOOL docked = self.topDocked && requestedDocked;

    NSScreen *screen = self.window.screen ?: [self activeScreen];
    NSRect full = screen ? screen.frame : NSMakeRect(0, 0, 1440, 900);
    NSRect visible = screen ? screen.visibleFrame : full;
    height = MIN(height, visible.size.height - 24.0);

    NSRect frame = self.window.frame;
    if (docked) {
      frame.origin.x = round(NSMidX(full) - width / 2.0);
      frame.origin.y = NSMaxY(full) - height;
    } else {
      frame.origin.y += frame.size.height - height;
      frame.origin.x += (frame.size.width - width) / 2.0;
      frame.origin.x = MAX(NSMinX(visible), MIN(frame.origin.x, NSMaxX(visible) - width));
      frame.origin.y = MAX(NSMinY(visible), MIN(frame.origin.y, NSMaxY(visible) - height));
    }
    frame.size.width = width;
    frame.size.height = height;

    [self applyNotchCornerMask:cornerRadius topDocked:docked];
    self.programmaticMove = YES;
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext *context) {
      context.duration = 0.20;
      context.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseInEaseOut];
      [self.window.animator setFrame:frame display:YES];
    } completionHandler:^{
      self.programmaticMove = NO;
    }];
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
  NSRect frame = self.window.frame; frame.origin.y += frame.size.height - 200; frame.size.height = 200; frame.size.width = MAX(frame.size.width, 320); [self.window setFrame:frame display:YES];
  NSString *html = [NSString stringWithFormat:@"<!doctype html><meta name='color-scheme' content='dark'><style>body{margin:0;padding:20px;background:rgba(10,10,12,0.94);color:rgba(255,255,255,0.92);font:13px -apple-system}strong{display:block;margin-bottom:8px}p{opacity:.72;line-height:1.55}button{padding:7px 14px;border:0;border-radius:8px;background:rgba(255,255,255,0.92);color:#0a0a0c;font:inherit;font-weight:600;cursor:pointer}</style><strong>Hoop 服务已停止</strong><p>%@</p><button onclick=\"window.webkit.messageHandlers.restart.postMessage({})\">重新连接</button>", escaped];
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

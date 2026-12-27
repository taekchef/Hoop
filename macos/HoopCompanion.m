#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

@interface WKWebView (HoopTransparent)
- (void)_setDrawsBackground:(BOOL)drawsBackground;
@end

@interface HoopPanel : NSPanel
@property BOOL allowsKeyWindow;
@end

@implementation HoopPanel
- (BOOL)canBecomeKeyWindow { return self.allowsKeyWindow; }
- (BOOL)canBecomeMainWindow { return NO; }
@end

@interface HoopEdgeTrackingView : NSView
@property(copy) void (^onMouseEntered)(void);
@property(copy) void (^onMouseExited)(void);
@end

@implementation HoopEdgeTrackingView
- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  for (NSTrackingArea *area in self.trackingAreas) {
    [self removeTrackingArea:area];
  }
  NSTrackingAreaOptions options = NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect;
  NSTrackingArea *trackingArea = [[NSTrackingArea alloc] initWithRect:self.bounds options:options owner:self userInfo:nil];
  [self addTrackingArea:trackingArea];
}

- (void)mouseEntered:(NSEvent *)event {
  if (self.onMouseEntered) self.onMouseEntered();
}

- (void)mouseExited:(NSEvent *)event {
  if (self.onMouseExited) self.onMouseExited();
}
@end

@interface HoopAppDelegate : NSObject <NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply, WKNavigationDelegate>
@property(strong) HoopPanel *window;
@property(strong) WKWebView *webView;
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
@property BOOL drawerExpanded;
@property BOOL drawerPinned;
@property BOOL drawerAttention;
@property(copy) NSString *drawerEdge;
@property(copy) NSString *drawerHeightMode;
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
  editItem.submenu = editMenu;
  [menu addItem:editItem];
  NSApp.mainMenu = menu;

  self.rootDir = [self option:@"--root"] ?: [NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:@"hoop"];
  self.nodePath = [self option:@"--node"] ?: [NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:@"node"];
  NSString *savedProject = [NSUserDefaults.standardUserDefaults stringForKey:@"HoopSelectedProject"];
  NSString *initialProject = [self option:@"--project"] ?: savedProject;
  self.needsSelection = !(initialProject.length && [NSFileManager.defaultManager fileExistsAtPath:initialProject]);
  self.projectDir = initialProject.length && [NSFileManager.defaultManager fileExistsAtPath:initialProject] ? initialProject : NSHomeDirectory();

  NSString *savedEdge = [NSUserDefaults.standardUserDefaults stringForKey:@"HoopDrawerEdge"];
  self.drawerEdge = [savedEdge isEqualToString:@"left"] ? @"left" : @"right";
  NSString *savedHeight = [NSUserDefaults.standardUserDefaults stringForKey:@"HoopDrawerHeightMode"];
  self.drawerHeightMode = [savedHeight isEqualToString:@"half"] ? @"half" : @"full";
  self.drawerPinned = [NSUserDefaults.standardUserDefaults boolForKey:@"HoopDrawerPinned"];
  self.drawerExpanded = self.needsSelection || self.drawerPinned;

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
  self.visibilityItem.title = @"显示侧边工作台";
  return NO;
}

- (void)makeStatusItem {
  self.statusItem = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
  self.statusItem.button.image = [NSImage imageWithSystemSymbolName:@"circle.dotted.circle" accessibilityDescription:@"Hoop"];
  self.statusItem.button.toolTip = @"Hoop · 正在启动";
  NSMenu *menu = [NSMenu new];
  self.visibilityItem = [menu addItemWithTitle:@"隐藏侧边工作台" action:@selector(toggleVisibility:) keyEquivalent:@""];
  [menu addItemWithTitle:@"展开 / 收起工作台" action:@selector(toggleDrawer:) keyEquivalent:@""];
  [menu addItemWithTitle:@"设置…" action:@selector(openSettings:) keyEquivalent:@","];
  self.pauseItem = [menu addItemWithTitle:@"暂停观察" action:@selector(toggleObservation:) keyEquivalent:@""];
  [menu addItem:NSMenuItem.separatorItem];
  [menu addItemWithTitle:@"退出 Hoop" action:@selector(terminate:) keyEquivalent:@"q"];
  self.statusItem.menu = menu;
}

- (void)toggleVisibility:(id)sender {
  if (self.window.visible) [self.window orderOut:nil]; else [self.window orderFront:nil];
  self.visibilityItem.title = self.window.visible ? @"隐藏侧边工作台" : @"显示侧边工作台";
}

- (void)toggleDrawer:(id)sender {
  [self.window orderFront:nil];
  self.visibilityItem.title = @"隐藏侧边工作台";
  [self.webView evaluateJavaScript:@"window.hoopNativeAction?.('toggle')" completionHandler:nil];
}

- (void)openSettings:(id)sender {
  [self.window orderFront:nil];
  self.visibilityItem.title = @"隐藏侧边工作台";
  [self.webView evaluateJavaScript:@"window.hoopNativeAction?.('settings')" completionHandler:nil];
}

- (void)toggleObservation:(id)sender {
  [self.webView evaluateJavaScript:@"window.hoopNativeAction?.('pause')" completionHandler:nil];
}

- (NSScreen *)targetScreen {
  if (self.window.screen) return self.window.screen;
  NSPoint pointer = NSEvent.mouseLocation;
  for (NSScreen *candidate in NSScreen.screens) {
    if (NSPointInRect(pointer, candidate.frame)) return candidate;
  }
  return NSScreen.mainScreen ?: NSScreen.screens.firstObject;
}

- (NSRect)edgeDockedFrameForExpanded:(BOOL)expanded edge:(NSString *)edge heightMode:(NSString *)heightMode {
  NSScreen *screen = [self targetScreen];
  NSRect visible = screen ? screen.visibleFrame : NSMakeRect(0, 0, 1440, 900);
  BOOL isLeft = [edge isEqualToString:@"left"];
  BOOL isHalf = [heightMode isEqualToString:@"half"];

  CGFloat width = expanded ? 380.0 : 10.0;
  CGFloat height = visible.size.height;
  CGFloat y = NSMinY(visible);

  if (expanded && isHalf) {
    height = MAX(460.0, MIN(visible.size.height - 32.0, round(visible.size.height * 0.62)));
    y = NSMinY(visible) + round((visible.size.height - height) / 2.0);
  }

  CGFloat x = isLeft ? NSMinX(visible) : (NSMaxX(visible) - width);
  return NSMakeRect(x, y, width, height);
}

- (void)applyDrawerFrameAnimated:(BOOL)animated {
  NSRect target = [self edgeDockedFrameForExpanded:self.drawerExpanded edge:self.drawerEdge heightMode:self.drawerHeightMode];
  self.window.allowsKeyWindow = self.drawerExpanded;

  if (animated) {
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext *context) {
      context.duration = 0.18;
      context.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
      [[self.window animator] setFrame:target display:YES];
    } completionHandler:nil];
  } else {
    [self.window setFrame:target display:YES animate:NO];
  }
}

- (void)makeWindow {
  NSRect initialFrame = [self edgeDockedFrameForExpanded:self.drawerExpanded edge:self.drawerEdge heightMode:self.drawerHeightMode];
  self.window = [[HoopPanel alloc]
    initWithContentRect:initialFrame
    styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskFullSizeContentView | NSWindowStyleMaskNonactivatingPanel
    backing:NSBackingStoreBuffered
    defer:NO];
  self.window.allowsKeyWindow = self.drawerExpanded;
  self.window.title = @"Hoop";
  self.window.backgroundColor = NSColor.clearColor;
  self.window.opaque = NO;
  self.window.hasShadow = YES;
  self.window.movableByWindowBackground = NO;
  self.window.floatingPanel = YES;
  self.window.level = NSFloatingWindowLevel;
  self.window.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary;
  self.window.minSize = NSMakeSize(6, 120);
  self.window.delegate = self;

  HoopEdgeTrackingView *rootView = [[HoopEdgeTrackingView alloc] initWithFrame:NSMakeRect(0, 0, initialFrame.size.width, initialFrame.size.height)];
  rootView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  rootView.wantsLayer = YES;
  rootView.layer.backgroundColor = NSColor.clearColor.CGColor;

  __weak typeof(self) weakSelf = self;
  rootView.onMouseEntered = ^{
    HoopAppDelegate *strongSelf = weakSelf;
    if (!strongSelf) return;
    [strongSelf.webView evaluateJavaScript:@"window.hoopNativeAction?.('edgeEnter')" completionHandler:nil];
  };
  rootView.onMouseExited = ^{
    HoopAppDelegate *strongSelf = weakSelf;
    if (!strongSelf || strongSelf.drawerPinned) return;
    [strongSelf.webView evaluateJavaScript:@"window.hoopNativeAction?.('edgeLeave')" completionHandler:nil];
  };

  WKWebViewConfiguration *configuration = [WKWebViewConfiguration new];
  configuration.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
  [configuration.userContentController addScriptMessageHandler:self name:@"projectPicker"];
  [configuration.userContentController addScriptMessageHandler:self name:@"resize"];
  [configuration.userContentController addScriptMessageHandler:self name:@"setDrawerLayout"];
  [configuration.userContentController addScriptMessageHandler:self name:@"drawerState"];
  [configuration.userContentController addScriptMessageHandler:self name:@"quit"];
  [configuration.userContentController addScriptMessageHandler:self name:@"projectSelected"];
  [configuration.userContentController addScriptMessageHandler:self name:@"status"];
  [configuration.userContentController addScriptMessageHandler:self name:@"restart"];
  [configuration.userContentController addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:@"clipboard"];

  self.webView = [[WKWebView alloc] initWithFrame:rootView.bounds configuration:configuration];
  self.webView.navigationDelegate = self;
  self.webView.underPageBackgroundColor = NSColor.clearColor;
  if ([self.webView respondsToSelector:@selector(_setDrawsBackground:)]) {
    [self.webView _setDrawsBackground:NO];
  }
  self.webView.wantsLayer = YES;
  self.webView.layer.backgroundColor = NSColor.clearColor.CGColor;
  self.webView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;

  if (NSClassFromString(@"NSGlassEffectView")) {
    NSGlassEffectView *glassView = [[NSGlassEffectView alloc] initWithFrame:rootView.bounds];
    glassView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    glassView.cornerRadius = 0;
    glassView.style = NSGlassEffectViewStyleRegular;
    self.webView.frame = glassView.bounds;
    glassView.contentView = self.webView;
    [rootView addSubview:glassView];
  } else {
    NSVisualEffectView *fallbackView = [[NSVisualEffectView alloc] initWithFrame:rootView.bounds];
    fallbackView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    fallbackView.material = NSVisualEffectMaterialHUDWindow;
    fallbackView.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    fallbackView.state = NSVisualEffectStateActive;
    self.webView.frame = fallbackView.bounds;
    [fallbackView addSubview:self.webView];
    [rootView addSubview:fallbackView];
  }

  self.window.contentView = rootView;

  [self showLoadingState];
  [self applyDrawerFrameAnimated:NO];
  [self.window orderFront:nil];
}

- (void)showLoadingState {
  [self.webView loadHTMLString:@"<!doctype html><meta name='color-scheme' content='dark'><style>body{margin:0;padding:16px;background:transparent;color:#a1a4ae;font:12px -apple-system}</style>正在启动 Hoop…" baseURL:nil];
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
  if ([message.name isEqualToString:@"setDrawerLayout"] || [message.name isEqualToString:@"drawerState"]) {
    if (![message.body isKindOfClass:NSDictionary.class]) return;
    NSDictionary *payload = (NSDictionary *)message.body;
    BOOL nextExpanded = [payload[@"expanded"] boolValue];
    NSString *edge = [payload[@"edge"] isEqualToString:@"left"] ? @"left" : @"right";
    NSString *heightMode = [payload[@"heightMode"] isEqualToString:@"half"] ? @"half" : @"full";
    BOOL pinned = [payload[@"pinned"] boolValue];
    BOOL attention = [payload[@"attention"] boolValue];

    BOOL edgeChanged = ![edge isEqualToString:self.drawerEdge];
    self.drawerExpanded = nextExpanded;
    self.drawerEdge = edge;
    self.drawerHeightMode = heightMode;
    self.drawerPinned = pinned;
    self.drawerAttention = attention;

    [NSUserDefaults.standardUserDefaults setObject:self.drawerEdge forKey:@"HoopDrawerEdge"];
    [NSUserDefaults.standardUserDefaults setObject:self.drawerHeightMode forKey:@"HoopDrawerHeightMode"];
    [NSUserDefaults.standardUserDefaults setBool:self.drawerPinned forKey:@"HoopDrawerPinned"];

    [self applyDrawerFrameAnimated:!edgeChanged];
    return;
  }
  if ([message.name isEqualToString:@"resize"]) {
    if (![message.body isKindOfClass:NSDictionary.class]) return;
    CGFloat width = [message.body[@"width"] doubleValue];
    self.drawerExpanded = width >= 120.0;
    [self applyDrawerFrameAnimated:YES];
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
  self.drawerExpanded = YES;
  [self applyDrawerFrameAnimated:NO];
  NSString *html = [NSString stringWithFormat:@"<!doctype html><meta name='color-scheme' content='dark'><style>body{margin:0;padding:24px;background:#141518;color:#e6e6ea;font:13px -apple-system}strong{display:block;margin-bottom:8px}p{opacity:.75;line-height:1.6}button{padding:8px 14px;border-radius:8px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.1);color:#e6e6ea;font:inherit;cursor:pointer}</style><strong>Hoop 服务已停止</strong><p>%@</p><button onclick=\"window.webkit.messageHandlers.restart.postMessage({})\">重新连接</button>", escaped];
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

#import <AppKit/AppKit.h>
#import <Carbon/Carbon.h>
#import <UserNotifications/UserNotifications.h>
#import <WebKit/WebKit.h>

static const CGFloat kHoopDefaultWidth = 720.0;
static const CGFloat kHoopDefaultHeight = 540.0;
static const CGFloat kHoopMinWidth = 680.0;
static const CGFloat kHoopMinHeight = 520.0;

@interface WKWebView (HoopTransparent)
- (void)_setDrawsBackground:(BOOL)drawsBackground;
@end

// Runtime-compatible declaration so macOS 13–15 SDKs compile cleanly while macOS 26 uses NSGlassEffectView.
@interface NSView (HoopGlassEffectCompat)
@property(strong) NSView *contentView;
@property CGFloat cornerRadius;
@property NSInteger style;
@end

@interface HoopPanel : NSPanel
@end
@implementation HoopPanel
- (BOOL)canBecomeKeyWindow { return YES; }
- (BOOL)canBecomeMainWindow { return NO; }
@end

@interface HoopAppDelegate : NSObject <
  NSApplicationDelegate,
  NSWindowDelegate,
  NSPopoverDelegate,
  UNUserNotificationCenterDelegate,
  WKScriptMessageHandler,
  WKScriptMessageHandlerWithReply,
  WKNavigationDelegate
>
@property(strong) NSPopover *popover;
@property(strong) NSViewController *popoverController;
@property(strong) NSView *surfaceHostView;
@property(strong) NSPanel *window;
@property(strong) WKWebView *webView;
@property(strong) NSTask *server;
@property(strong) NSMutableString *outputBuffer;
@property(copy) NSString *rootDir;
@property(copy) NSString *projectDir;
@property(copy) NSString *nodePath;
@property(strong) NSURL *serverURL;
@property(strong) NSStatusItem *statusItem;
@property(strong) NSMenu *statusMenu;
@property(strong) NSMenuItem *pauseItem;
@property(strong) NSMenuItem *visibilityItem;
@property BOOL loadedHoop;
@property BOOL terminating;
@property BOOL needsSelection;
@property BOOL pinnedWindow;
@property BOOL isDriftState;
@property BOOL nativeNotificationsEnabled;
@property(copy) NSString *lastNotifiedSessionKey;
@property EventHotKeyRef hotKeyRef;
@end

static OSStatus HoopHotKeyHandler(EventHandlerCallRef nextHandler, EventRef event, void *userData) {
  HoopAppDelegate *delegate = (__bridge HoopAppDelegate *)userData;
  dispatch_async(dispatch_get_main_queue(), ^{
    [delegate toggleInspector:nil];
  });
  return noErr;
}

@implementation HoopAppDelegate

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
  [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
  self.nativeNotificationsEnabled = YES;
  [self setupMainMenu];

  self.rootDir = [self option:@"--root"] ?: [NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:@"hoop"];
  self.nodePath = [self option:@"--node"] ?: [NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:@"node"];
  NSString *savedProject = [NSUserDefaults.standardUserDefaults stringForKey:@"HoopSelectedProject"];
  NSString *initialProject = [self option:@"--project"] ?: savedProject;
  self.needsSelection = !(initialProject.length && [NSFileManager.defaultManager fileExistsAtPath:initialProject]);
  self.projectDir = initialProject.length && [NSFileManager.defaultManager fileExistsAtPath:initialProject] ? initialProject : NSHomeDirectory();

  [self makeStatusItem];
  [self makeWebSurface];
  [self makePopover];
  [self makeDetachedPanel];
  [self setupNotifications];
  [self registerGlobalHotKey];
  [self startServer];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender { return NO; }

- (void)applicationWillTerminate:(NSNotification *)notification {
  self.terminating = YES;
  if (self.hotKeyRef) {
    UnregisterEventHotKey(self.hotKeyRef);
    self.hotKeyRef = NULL;
  }
  [self.server terminate];
}

- (void)setupMainMenu {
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
}

#pragma mark - Menu Bar Status Item

- (NSImage *)drawHoopStatusIconWithDrift:(BOOL)drift {
  NSSize size = NSMakeSize(18, 18);
  NSImage *image = [NSImage imageWithSize:size flipped:NO drawingHandler:^BOOL(NSRect dstRect) {
    NSColor *ringColor = drift ? [NSColor labelColor] : [NSColor labelColor];
    [ringColor setStroke];

    NSBezierPath *outer = [NSBezierPath bezierPath];
    outer.lineWidth = 1.75;
    outer.lineCapStyle = NSLineCapStyleRound;
    [outer appendBezierPathWithArcWithCenter:NSMakePoint(9, 9) radius:6.2 startAngle:42 endAngle:342 clockwise:NO];
    [outer stroke];

    NSBezierPath *inner = [NSBezierPath bezierPath];
    inner.lineWidth = 1.5;
    inner.lineCapStyle = NSLineCapStyleRound;
    [inner appendBezierPathWithArcWithCenter:NSMakePoint(9, 9) radius:3.2 startAngle:222 endAngle:162 clockwise:NO];
    [inner stroke];

    if (drift) {
      NSColor *amber = [NSColor colorWithSRGBRed:0.961 green:0.620 blue:0.043 alpha:1.0];
      [amber setFill];
      NSBezierPath *badge = [NSBezierPath bezierPathWithOvalInRect:NSMakeRect(12.2, 12.2, 4.8, 4.8)];
      [badge fill];
    }
    return YES;
  }];
  // Keep template rendering when aligned; disable template when drawing amber drift badge.
  image.template = !drift;
  return image;
}

- (void)makeStatusItem {
  self.statusItem = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
  NSStatusBarButton *button = self.statusItem.button;
  button.image = [self drawHoopStatusIconWithDrift:NO];
  button.toolTip = @"Hoop · 菜单栏常驻（⌘⇧H 唤起检查器）";
  button.target = self;
  button.action = @selector(handleStatusItemClick:);
  [button sendActionOn:(NSEventMaskLeftMouseUp | NSEventMaskRightMouseUp)];

  NSMenu *menu = [NSMenu new];
  self.visibilityItem = [menu addItemWithTitle:@"打开 Hoop 检查器" action:@selector(toggleInspector:) keyEquivalent:@""];
  [menu addItemWithTitle:@"设置…" action:@selector(openSettings:) keyEquivalent:@","];
  self.pauseItem = [menu addItemWithTitle:@"暂停观察" action:@selector(toggleObservation:) keyEquivalent:@""];
  [menu addItem:NSMenuItem.separatorItem];
  [menu addItemWithTitle:@"退出 Hoop" action:@selector(terminate:) keyEquivalent:@"q"];
  self.statusMenu = menu;
}

- (void)handleStatusItemClick:(id)sender {
  NSEvent *event = NSApp.currentEvent;
  BOOL isRightClick = event.type == NSEventTypeRightMouseUp || (event.modifierFlags & NSEventModifierFlagControl);
  if (isRightClick) {
    self.statusItem.menu = self.statusMenu;
    [self.statusItem.button performClick:nil];
    self.statusItem.menu = nil;
    return;
  }
  [self toggleInspector:sender];
}

#pragma mark - Web Surface, Popover & Detached Panel

- (void)makeWebSurface {
  NSRect initialRect = NSMakeRect(0, 0, kHoopDefaultWidth, kHoopDefaultHeight);
  WKWebViewConfiguration *configuration = [WKWebViewConfiguration new];
  configuration.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
  [configuration.userContentController addScriptMessageHandler:self name:@"projectPicker"];
  [configuration.userContentController addScriptMessageHandler:self name:@"resize"];
  [configuration.userContentController addScriptMessageHandler:self name:@"quit"];
  [configuration.userContentController addScriptMessageHandler:self name:@"projectSelected"];
  [configuration.userContentController addScriptMessageHandler:self name:@"status"];
  [configuration.userContentController addScriptMessageHandler:self name:@"restart"];
  [configuration.userContentController addScriptMessageHandler:self name:@"pinWindow"];
  [configuration.userContentController addScriptMessageHandler:self name:@"preferences"];
  [configuration.userContentController addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:@"clipboard"];

  self.webView = [[WKWebView alloc] initWithFrame:initialRect configuration:configuration];
  self.webView.navigationDelegate = self;
  self.webView.underPageBackgroundColor = NSColor.clearColor;
  if ([self.webView respondsToSelector:@selector(_setDrawsBackground:)]) {
    [self.webView _setDrawsBackground:NO];
  }
  self.webView.wantsLayer = YES;
  self.webView.layer.backgroundColor = NSColor.clearColor.CGColor;
  self.webView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;

  // Runtime detection for macOS 26 NSGlassEffectView with graceful fallback to NSVisualEffectView on macOS 13–15.
  Class glassClass = NSClassFromString(@"NSGlassEffectView");
  if (glassClass) {
    NSView *glassView = [[glassClass alloc] initWithFrame:initialRect];
    glassView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    if ([glassView respondsToSelector:@selector(setCornerRadius:)]) {
      glassView.cornerRadius = 12;
    }
    if ([glassView respondsToSelector:@selector(setContentView:)]) {
      self.webView.frame = glassView.bounds;
      glassView.contentView = self.webView;
    } else {
      [glassView addSubview:self.webView];
    }
    self.surfaceHostView = glassView;
  } else {
    NSVisualEffectView *effectView = [[NSVisualEffectView alloc] initWithFrame:initialRect];
    effectView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    effectView.material = NSVisualEffectMaterialPopover;
    effectView.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    effectView.state = NSVisualEffectStateActive;
    self.webView.frame = effectView.bounds;
    [effectView addSubview:self.webView];
    self.surfaceHostView = effectView;
  }

  [self showLoadingState];
}

- (void)makePopover {
  self.popoverController = [NSViewController new];
  self.popoverController.view = self.surfaceHostView;

  self.popover = [NSPopover new];
  self.popover.contentViewController = self.popoverController;
  self.popover.contentSize = NSMakeSize(kHoopDefaultWidth, kHoopDefaultHeight);
  self.popover.behavior = NSPopoverBehaviorTransient;
  self.popover.animates = YES;
  self.popover.delegate = self;
}

- (void)makeDetachedPanel {
  self.window = [[HoopPanel alloc]
    initWithContentRect:NSMakeRect(0, 0, kHoopDefaultWidth, kHoopDefaultHeight)
    styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskResizable | NSWindowStyleMaskFullSizeContentView | NSWindowStyleMaskNonactivatingPanel
    backing:NSBackingStoreBuffered
    defer:NO];
  self.window.title = @"Hoop Inspector";
  self.window.titleVisibility = NSWindowTitleHidden;
  self.window.titlebarAppearsTransparent = YES;
  self.window.backgroundColor = NSColor.clearColor;
  self.window.opaque = NO;
  self.window.movableByWindowBackground = YES;
  self.window.floatingPanel = YES;
  self.window.level = NSFloatingWindowLevel;
  self.window.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary;
  self.window.minSize = NSMakeSize(kHoopMinWidth, kHoopMinHeight);
  self.window.delegate = self;
  // Intentionally do NOT orderFront on launch: 0px desktop occlusion by default.
}

- (void)attachSurfaceToPopover {
  if (self.surfaceHostView.superview) [self.surfaceHostView removeFromSuperview];
  self.surfaceHostView.frame = NSMakeRect(0, 0, self.popover.contentSize.width, self.popover.contentSize.height);
  self.popoverController.view = self.surfaceHostView;
}

- (void)attachSurfaceToDetachedPanel {
  if (self.popover.isShown) [self.popover performClose:nil];
  if (self.surfaceHostView.superview) [self.surfaceHostView removeFromSuperview];
  self.surfaceHostView.frame = self.window.contentView.bounds;
  self.window.contentView = self.surfaceHostView;
}

- (void)showInspectorPopover {
  if (self.pinnedWindow) {
    [self attachSurfaceToDetachedPanel];
    [self.window orderFront:nil];
    self.visibilityItem.title = @"隐藏 Hoop 检查器";
    return;
  }
  NSStatusBarButton *button = self.statusItem.button;
  if (!button) return;
  [self attachSurfaceToPopover];
  if (!self.popover.isShown) {
    [self.popover showRelativeToRect:button.bounds ofView:button preferredEdge:NSRectEdgeMinY];
  }
  self.visibilityItem.title = @"隐藏 Hoop 检查器";
}

- (void)toggleInspector:(id)sender {
  if (self.pinnedWindow) {
    if (self.window.visible) {
      [self.window orderOut:nil];
      self.visibilityItem.title = @"打开 Hoop 检查器";
    } else {
      [self showInspectorPopover];
    }
    return;
  }
  if (self.popover.isShown) {
    [self.popover performClose:sender];
    self.visibilityItem.title = @"打开 Hoop 检查器";
  } else {
    [self showInspectorPopover];
  }
}

- (void)openSettings:(id)sender {
  [self showInspectorPopover];
  [self.webView evaluateJavaScript:@"window.hoopNativeAction?.('settings')" completionHandler:nil];
}

- (void)toggleObservation:(id)sender {
  [self.webView evaluateJavaScript:@"window.hoopNativeAction?.('pause')" completionHandler:nil];
}

- (void)popoverDidClose:(NSNotification *)notification {
  self.visibilityItem.title = @"打开 Hoop 检查器";
}

- (BOOL)windowShouldClose:(NSWindow *)sender {
  [sender orderOut:nil];
  self.visibilityItem.title = @"打开 Hoop 检查器";
  return NO;
}

#pragma mark - Global HotKey (Cmd+Shift+H)

- (void)registerGlobalHotKey {
  EventHotKeyID hotKeyID = { 'HOOP', 1 };
  EventTypeSpec eventType = { kEventClassKeyboard, kEventHotKeyPressed };
  InstallApplicationEventHandler(&HoopHotKeyHandler, 1, &eventType, (__bridge void *)self, NULL);
  RegisterEventHotKey(kVK_ANSI_H, cmdKey | shiftKey, hotKeyID, GetApplicationEventTarget(), 0, &_hotKeyRef);
}

#pragma mark - Native Notifications (UNUserNotificationCenter)

- (BOOL)canUseUserNotifications {
  NSBundle *bundle = NSBundle.mainBundle;
  return bundle.bundleIdentifier.length > 0 && [bundle.bundlePath hasSuffix:@".app"];
}

- (void)setupNotifications {
  if (![self canUseUserNotifications]) return;
  UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
  center.delegate = self;
  [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge)
                        completionHandler:^(BOOL granted, NSError * _Nullable error) {
    (void)granted; (void)error;
  }];
}

- (void)postDriftNotificationForProject:(NSString *)projectName summary:(NSString *)summary sessionId:(NSString *)sessionId {
  if (!self.nativeNotificationsEnabled || ![self canUseUserNotifications]) return;
  NSString *key = [NSString stringWithFormat:@"%@:%@", sessionId ?: @"", summary ?: @""];
  if ([key isEqualToString:self.lastNotifiedSessionKey]) return;
  self.lastNotifiedSessionKey = key;

  UNMutableNotificationContent *content = [UNMutableNotificationContent new];
  content.title = [NSString stringWithFormat:@"Hoop 检测到偏航 · %@", projectName.length ? projectName : @"当前项目"];
  content.body = summary.length ? summary : @"Agent 当前行动可能偏离了你的原始约束，点击打开检查器查看 Diff 与纠偏。";
  content.sound = [UNNotificationSound defaultSound];
  if (sessionId.length) {
    content.userInfo = @{ @"sessionId": sessionId };
  }

  UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:[NSUUID UUID].UUIDString content:content trigger:nil];
  [[UNUserNotificationCenter currentNotificationCenter] addNotificationRequest:request withCompletionHandler:nil];
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions options))completionHandler {
  completionHandler(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionSound);
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
didReceiveNotificationResponse:(UNNotificationResponse *)response
         withCompletionHandler:(void (^)(void))completionHandler {
  NSString *sessionId = response.notification.request.content.userInfo[@"sessionId"];
  dispatch_async(dispatch_get_main_queue(), ^{
    [self showInspectorPopover];
    if ([sessionId isKindOfClass:NSString.class] && sessionId.length) {
      NSData *data = [NSJSONSerialization dataWithJSONObject:@[sessionId] options:0 error:nil];
      NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
      [self.webView evaluateJavaScript:[NSString stringWithFormat:@"window.hoopNativeAction?.('focusSession', %@[0])", json] completionHandler:nil];
    }
    completionHandler();
  });
}

#pragma mark - Server Process & Bridge

- (void)showLoadingState {
  [self.webView loadHTMLString:@"<!doctype html><meta name='color-scheme' content='dark'><style>body{margin:0;padding:24px;background:#1C1E22;color:#E6E8EC;font:13px -apple-system}</style>正在启动 Hoop Inspector…" baseURL:nil];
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
  NSMutableArray *arguments = [NSMutableArray arrayWithArray:@[
    [self.rootDir stringByAppendingPathComponent:@"bin/hoop.mjs"],
    @"serve", @"--port", @"0", @"--no-open", @"--project", self.projectDir
  ]];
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
  if ([message.name isEqualToString:@"preferences"]) {
    if (![message.body isKindOfClass:NSDictionary.class]) return;
    if (message.body[@"nativeNotifications"]) {
      self.nativeNotificationsEnabled = [message.body[@"nativeNotifications"] boolValue];
    }
    return;
  }
  if ([message.name isEqualToString:@"pinWindow"]) {
    if (![message.body isKindOfClass:NSDictionary.class]) return;
    self.pinnedWindow = [message.body[@"pinned"] boolValue];
    [self showInspectorPopover];
    return;
  }
  if ([message.name isEqualToString:@"status"]) {
    if (![message.body isKindOfClass:NSDictionary.class]) return;
    BOOL attention = [message.body[@"attention"] boolValue];
    BOOL wasDrift = self.isDriftState;
    self.isDriftState = attention;
    self.statusItem.button.image = [self drawHoopStatusIconWithDrift:attention];
    self.statusItem.button.toolTip = [@"Hoop · " stringByAppendingString:message.body[@"title"] ?: @""];
    self.pauseItem.title = [message.body[@"observing"] boolValue] ? @"暂停观察" : @"继续观察";
    BOOL notifyDrift = [message.body[@"notifyDrift"] boolValue] || (attention && !wasDrift);
    if (notifyDrift) {
      [self postDriftNotificationForProject:message.body[@"projectName"]
                                    summary:message.body[@"summary"]
                                  sessionId:message.body[@"sessionId"]];
    }
    return;
  }
  if ([message.name isEqualToString:@"resize"]) {
    if (![message.body isKindOfClass:NSDictionary.class]) return;
    CGFloat width = MAX(kHoopMinWidth, MIN(1280.0, [message.body[@"width"] doubleValue]));
    CGFloat height = MAX(kHoopMinHeight, MIN(800.0, [message.body[@"height"] doubleValue]));
    self.popover.contentSize = NSMakeSize(width, height);
    if (self.pinnedWindow) {
      NSRect frame = self.window.frame;
      frame.size = NSMakeSize(width, height);
      [self.window setFrame:frame display:YES animate:NO];
    }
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
  [panel beginWithCompletionHandler:^(NSModalResponse result) {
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
    NSURL *url = [NSURL URLWithString:[value stringByAppendingString:@"/inspector.html?native=1"]];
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
  NSString *html = [NSString stringWithFormat:@"<!doctype html><meta name='color-scheme' content='dark'><style>body{margin:0;padding:24px;background:#1C1E22;color:#E6E8EC;font:13px -apple-system}strong{display:block;margin-bottom:8px}p{opacity:.75;line-height:1.6}button{padding:7px 14px;border-radius:6px;border:1px solid rgba(255,255,255,.14);background:#25272D;color:#E6E8EC;font:inherit;cursor:pointer}</style><strong>Hoop 服务已停止</strong><p>%@</p><button onclick=\"window.webkit.messageHandlers.restart.postMessage({})\">重新连接</button>", escaped];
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

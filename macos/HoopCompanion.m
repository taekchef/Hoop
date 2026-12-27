#import <AppKit/AppKit.h>
#import <Carbon/Carbon.h>
#import <WebKit/WebKit.h>

static const UInt32 kHoopHotKeySignature = 'HOOP';
static const UInt32 kHoopHotKeyOptionSpace = 1;
static const UInt32 kHoopHotKeyCmdShiftH = 2;
static const CGFloat kHoopPaletteWidth = 640.0;
static const CGFloat kHoopPaletteHeight = 500.0;

@interface WKWebView (HoopTransparent)
- (void)_setDrawsBackground:(BOOL)drawsBackground;
@end

@interface HoopPanel : NSPanel
@end
@implementation HoopPanel
- (BOOL)canBecomeKeyWindow { return YES; }
- (BOOL)canBecomeMainWindow { return NO; }
@end

@interface HoopToastClickView : NSView
@property(copy) dispatch_block_t onClick;
@end
@implementation HoopToastClickView
- (BOOL)acceptsFirstMouse:(NSEvent *)event { return YES; }
- (void)mouseDown:(NSEvent *)event {
  if (self.onClick) self.onClick();
}
@end

@interface HoopAppDelegate : NSObject <NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply, WKNavigationDelegate>
@property(strong) NSPanel *window;
@property(strong) NSPanel *driftToastPanel;
@property(strong) NSTimer *driftToastTimer;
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
@property(copy) NSString *lastNotifiedAttentionId;
@property BOOL driftAlertEnabled;
@property BOOL loadedHoop;
@property BOOL terminating;
@property BOOL needsSelection;
@property EventHotKeyRef optionSpaceHotKey;
@property EventHotKeyRef cmdShiftHHotKey;
@property EventHandlerRef hotKeyHandler;
- (void)togglePalette:(id)sender;
@end

static OSStatus HoopHotKeyCallback(EventHandlerCallRef nextHandler, EventRef eventRef, void *userData) {
  HoopAppDelegate *delegate = (__bridge HoopAppDelegate *)userData;
  if (!delegate) return noErr;
  EventHotKeyID hotKeyID;
  if (GetEventParameter(eventRef, kEventParamDirectObject, typeEventHotKeyID, NULL, sizeof(hotKeyID), NULL, &hotKeyID) == noErr) {
    if (hotKeyID.signature == kHoopHotKeySignature &&
        (hotKeyID.id == kHoopHotKeyOptionSpace || hotKeyID.id == kHoopHotKeyCmdShiftH)) {
      dispatch_async(dispatch_get_main_queue(), ^{
        [delegate togglePalette:nil];
      });
    }
  }
  return noErr;
}

@implementation HoopAppDelegate

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
  [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
  self.driftAlertEnabled = YES;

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

  [self makeStatusItem];
  [self makeWindow];
  [self registerGlobalHotKeys];
  [self startServer];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender { return NO; }

- (void)applicationWillTerminate:(NSNotification *)notification {
  self.terminating = YES;
  [self unregisterGlobalHotKeys];
  [self dismissDriftToast];
  [self.server terminate];
}

- (void)registerGlobalHotKeys {
  EventTypeSpec eventType;
  eventType.eventClass = kEventClassKeyboard;
  eventType.eventKind = kEventHotKeyPressed;
  InstallApplicationEventHandler(&HoopHotKeyCallback, 1, &eventType, (__bridge void *)self, &_hotKeyHandler);

  EventHotKeyID optSpaceId = { kHoopHotKeySignature, kHoopHotKeyOptionSpace };
  RegisterEventHotKey(kVK_Space, optionKey, optSpaceId, GetApplicationEventTarget(), 0, &_optionSpaceHotKey);

  EventHotKeyID cmdShiftHId = { kHoopHotKeySignature, kHoopHotKeyCmdShiftH };
  RegisterEventHotKey(kVK_ANSI_H, cmdKey | shiftKey, cmdShiftHId, GetApplicationEventTarget(), 0, &_cmdShiftHHotKey);
}

- (void)unregisterGlobalHotKeys {
  if (self.optionSpaceHotKey) {
    UnregisterEventHotKey(self.optionSpaceHotKey);
    self.optionSpaceHotKey = NULL;
  }
  if (self.cmdShiftHHotKey) {
    UnregisterEventHotKey(self.cmdShiftHHotKey);
    self.cmdShiftHHotKey = NULL;
  }
  if (self.hotKeyHandler) {
    RemoveEventHandler(self.hotKeyHandler);
    self.hotKeyHandler = NULL;
  }
}

- (BOOL)windowShouldClose:(NSWindow *)sender {
  [self hidePalette];
  return NO;
}

- (void)windowDidResignKey:(NSNotification *)notification {
  if (notification.object != self.window) return;
  if (self.window.attachedSheet != nil) return;
  [self hidePalette];
}

- (void)makeStatusItem {
  self.statusItem = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
  self.statusItem.button.image = [NSImage imageWithSystemSymbolName:@"circle.dotted.circle" accessibilityDescription:@"Hoop"];
  self.statusItem.button.toolTip = @"Hoop · Zero-UI 待机中（按 ⌥Space / ⌘⇧H 唤起）";
  NSMenu *menu = [NSMenu new];
  self.visibilityItem = [menu addItemWithTitle:@"唤起命令面板 (⌥Space / ⌘⇧H)" action:@selector(togglePalette:) keyEquivalent:@""];
  [menu addItemWithTitle:@"查看变更 Diff (⌘3)" action:@selector(openDiff:) keyEquivalent:@""];
  [menu addItemWithTitle:@"偏好设置…" action:@selector(openSettings:) keyEquivalent:@","];
  self.pauseItem = [menu addItemWithTitle:@"暂停观察" action:@selector(toggleObservation:) keyEquivalent:@""];
  [menu addItem:NSMenuItem.separatorItem];
  [menu addItemWithTitle:@"退出 Hoop" action:@selector(terminate:) keyEquivalent:@"q"];
  self.statusItem.menu = menu;
}

- (NSScreen *)activeScreen {
  NSPoint pointer = NSEvent.mouseLocation;
  for (NSScreen *candidate in NSScreen.screens) {
    if (NSPointInRect(pointer, candidate.frame)) return candidate;
  }
  return NSScreen.mainScreen ?: NSScreen.screens.firstObject;
}

- (void)placeCenteredOnActiveScreen:(NSWindow *)window {
  NSScreen *screen = [self activeScreen];
  if (!screen) return;
  NSRect visible = screen.visibleFrame;
  NSRect frame = window.frame;
  CGFloat x = NSMidX(visible) - frame.size.width / 2.0;
  CGFloat y = NSMaxY(visible) - frame.size.height - round(visible.size.height * 0.16);
  y = MAX(NSMinY(visible) + 24.0, MIN(y, NSMaxY(visible) - frame.size.height - 24.0));
  [window setFrameOrigin:NSMakePoint(round(x), round(y))];
}

- (void)showPaletteWithAction:(NSString *)action {
  [self dismissDriftToast];
  [self placeCenteredOnActiveScreen:self.window];
  [self.window orderFrontRegardless];
  [self.window makeKeyWindow];
  self.visibilityItem.title = @"隐藏命令面板 (Esc)";
  if (action.length) {
    NSString *js = [NSString stringWithFormat:@"window.hoopNativeAction?.('%@')", action];
    [self.webView evaluateJavaScript:js completionHandler:nil];
  }
}

- (void)hidePalette {
  [self.window orderOut:nil];
  self.visibilityItem.title = @"唤起命令面板 (⌥Space / ⌘⇧H)";
}

- (void)togglePalette:(id)sender {
  if (self.window.visible) {
    [self hidePalette];
  } else {
    [self showPaletteWithAction:@"summon"];
  }
}

- (void)openSettings:(id)sender {
  [self showPaletteWithAction:@"settings"];
}

- (void)openDiff:(id)sender {
  [self showPaletteWithAction:@"diff"];
}

- (void)toggleObservation:(id)sender {
  [self.webView evaluateJavaScript:@"window.hoopNativeAction?.('pause')" completionHandler:nil];
}

- (void)makeWindow {
  NSSize size = NSMakeSize(kHoopPaletteWidth, kHoopPaletteHeight);
  self.window = [[HoopPanel alloc]
    initWithContentRect:NSMakeRect(0, 0, size.width, size.height)
    styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskFullSizeContentView | NSWindowStyleMaskNonactivatingPanel
    backing:NSBackingStoreBuffered
    defer:NO];
  self.window.title = @"Hoop";
  self.window.backgroundColor = NSColor.clearColor;
  self.window.opaque = NO;
  self.window.hasShadow = YES;
  self.window.movableByWindowBackground = NO;
  self.window.floatingPanel = YES;
  self.window.hidesOnDeactivate = NO;
  self.window.level = NSFloatingWindowLevel;
  self.window.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary | NSWindowCollectionBehaviorTransient;
  self.window.minSize = NSMakeSize(kHoopPaletteWidth, 420);
  self.window.delegate = self;

  NSView *rootView = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, size.width, size.height)];
  rootView.wantsLayer = YES;
  rootView.layer.backgroundColor = NSColor.clearColor.CGColor;
  NSRect glassFrame = rootView.bounds;

  WKWebViewConfiguration *configuration = [WKWebViewConfiguration new];
  configuration.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
  [configuration.userContentController addScriptMessageHandler:self name:@"projectPicker"];
  [configuration.userContentController addScriptMessageHandler:self name:@"resize"];
  [configuration.userContentController addScriptMessageHandler:self name:@"hide"];
  [configuration.userContentController addScriptMessageHandler:self name:@"preferences"];
  [configuration.userContentController addScriptMessageHandler:self name:@"quit"];
  [configuration.userContentController addScriptMessageHandler:self name:@"projectSelected"];
  [configuration.userContentController addScriptMessageHandler:self name:@"status"];
  [configuration.userContentController addScriptMessageHandler:self name:@"restart"];
  [configuration.userContentController addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:@"clipboard"];

  self.webView = [[WKWebView alloc] initWithFrame:glassFrame configuration:configuration];
  self.webView.navigationDelegate = self;
  self.webView.underPageBackgroundColor = NSColor.clearColor;
  if ([self.webView respondsToSelector:@selector(_setDrawsBackground:)]) {
    [self.webView _setDrawsBackground:NO];
  }
  self.webView.wantsLayer = YES;
  self.webView.layer.backgroundColor = NSColor.clearColor.CGColor;
  self.webView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;

  if (@available(macOS 26.0, *)) {
    NSGlassEffectView *glassView = [[NSGlassEffectView alloc] initWithFrame:glassFrame];
    glassView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    glassView.cornerRadius = 14;
    glassView.style = NSGlassEffectViewStyleRegular;
    self.webView.frame = glassView.bounds;
    glassView.contentView = self.webView;
    [rootView addSubview:glassView];
  } else {
    NSVisualEffectView *fallbackView = [[NSVisualEffectView alloc] initWithFrame:glassFrame];
    fallbackView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    fallbackView.material = NSVisualEffectMaterialHUDWindow;
    fallbackView.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    fallbackView.state = NSVisualEffectStateActive;
    fallbackView.appearance = [NSAppearance appearanceNamed:NSAppearanceNameVibrantDark];
    fallbackView.wantsLayer = YES;
    fallbackView.layer.cornerRadius = 14;
    fallbackView.layer.masksToBounds = YES;
    self.webView.frame = fallbackView.bounds;
    [fallbackView addSubview:self.webView];
    [rootView addSubview:fallbackView];
  }

  self.window.contentView = rootView;
  [self showLoadingState];
  [self placeCenteredOnActiveScreen:self.window];
  // Zero-UI on startup: panel stays hidden until invoked via global hotkey or menu bar.
}

- (void)showDriftToastWithTitle:(NSString *)title {
  if (!self.driftAlertEnabled || self.window.visible) return;
  [self dismissDriftToast];

  NSSize toastSize = NSMakeSize(360, 66);
  NSPanel *toast = [[NSPanel alloc]
    initWithContentRect:NSMakeRect(0, 0, toastSize.width, toastSize.height)
    styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
    backing:NSBackingStoreBuffered
    defer:NO];
  toast.backgroundColor = NSColor.clearColor;
  toast.opaque = NO;
  toast.hasShadow = YES;
  toast.floatingPanel = YES;
  toast.level = NSFloatingWindowLevel;
  toast.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary | NSWindowCollectionBehaviorTransient;

  NSVisualEffectView *bg = [[NSVisualEffectView alloc] initWithFrame:NSMakeRect(0, 0, toastSize.width, toastSize.height)];
  bg.material = NSVisualEffectMaterialHUDWindow;
  bg.blendingMode = NSVisualEffectBlendingModeBehindWindow;
  bg.state = NSVisualEffectStateActive;
  bg.appearance = [NSAppearance appearanceNamed:NSAppearanceNameVibrantDark];
  bg.wantsLayer = YES;
  bg.layer.cornerRadius = 12;
  bg.layer.masksToBounds = YES;
  bg.layer.borderWidth = 1.0;
  bg.layer.borderColor = [NSColor colorWithWhite:1.0 alpha:0.12].CGColor;

  NSView *accent = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 3, toastSize.height)];
  accent.wantsLayer = YES;
  accent.layer.backgroundColor = [NSColor colorWithRed:0.961 green:0.620 blue:0.043 alpha:1.0].CGColor;
  [bg addSubview:accent];

  NSTextField *titleField = [NSTextField labelWithString:title.length ? title : @"检测到方向偏航"];
  titleField.frame = NSMakeRect(16, 36, toastSize.width - 28, 18);
  titleField.font = [NSFont systemFontOfSize:12.5 weight:NSFontWeightSemibold];
  titleField.textColor = [NSColor colorWithRed:0.961 green:0.620 blue:0.043 alpha:1.0];
  [bg addSubview:titleField];

  NSTextField *hintField = [NSTextField labelWithString:@"按 ⌥Space / ⌘⇧H 唤起 Hoop 命令面板"];
  hintField.frame = NSMakeRect(16, 14, toastSize.width - 28, 18);
  hintField.font = [NSFont systemFontOfSize:11.5 weight:NSFontWeightRegular];
  hintField.textColor = [NSColor colorWithWhite:1.0 alpha:0.72];
  [bg addSubview:hintField];

  __weak typeof(self) weakSelf = self;
  HoopToastClickView *clickOverlay = [[HoopToastClickView alloc] initWithFrame:bg.bounds];
  clickOverlay.onClick = ^{
    [weakSelf showPaletteWithAction:@"summon"];
  };
  [bg addSubview:clickOverlay];
  toast.contentView = bg;

  NSScreen *screen = [self activeScreen];
  if (screen) {
    NSRect visible = screen.visibleFrame;
    [toast setFrameOrigin:NSMakePoint(NSMaxX(visible) - toastSize.width - 20, NSMaxY(visible) - toastSize.height - 20)];
  }
  self.driftToastPanel = toast;
  [toast orderFrontRegardless];
  self.driftToastTimer = [NSTimer scheduledTimerWithTimeInterval:5.0 repeats:NO block:^(NSTimer *timer) {
    [weakSelf dismissDriftToast];
  }];
}

- (void)dismissDriftToast {
  [self.driftToastTimer invalidate];
  self.driftToastTimer = nil;
  [self.driftToastPanel orderOut:nil];
  self.driftToastPanel = nil;
}

- (void)showLoadingState {
  [self.webView loadHTMLString:@"<!doctype html><meta name='color-scheme' content='dark'><style>body{margin:0;padding:20px;background:transparent;color:rgba(255,255,255,.8);font:13px -apple-system}</style>正在启动 Hoop 命令面板…" baseURL:nil];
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
  if ([message.name isEqualToString:@"hide"]) { [self hidePalette]; return; }
  if ([message.name isEqualToString:@"preferences"]) {
    if ([message.body isKindOfClass:NSDictionary.class] && message.body[@"driftAlert"] != nil) {
      self.driftAlertEnabled = [message.body[@"driftAlert"] boolValue];
    }
    return;
  }
  if ([message.name isEqualToString:@"projectSelected"]) {
    if (![message.body isKindOfClass:NSString.class]) return;
    self.projectDir = message.body;
    self.needsSelection = NO;
    [NSUserDefaults.standardUserDefaults setObject:self.projectDir forKey:@"HoopSelectedProject"];
    return;
  }
  if ([message.name isEqualToString:@"status"]) {
    if (![message.body isKindOfClass:NSDictionary.class]) return;
    NSString *title = message.body[@"title"] ?: @"";
    BOOL attention = [message.body[@"attention"] boolValue];
    NSString *attentionId = [message.body[@"attentionId"] isKindOfClass:NSString.class] ? message.body[@"attentionId"] : @"";
    if (message.body[@"driftAlert"] != nil) {
      self.driftAlertEnabled = [message.body[@"driftAlert"] boolValue];
    }
    self.statusItem.button.toolTip = [@"Hoop · " stringByAppendingString:title];
    self.statusItem.button.title = attention ? @" ·" : @"";
    self.pauseItem.title = [message.body[@"observing"] boolValue] ? @"暂停观察" : @"继续观察";
    if (attention && attentionId.length && ![attentionId isEqualToString:self.lastNotifiedAttentionId]) {
      self.lastNotifiedAttentionId = attentionId;
      [self showDriftToastWithTitle:title];
    }
    return;
  }
  if ([message.name isEqualToString:@"resize"]) {
    if (![message.body isKindOfClass:NSDictionary.class]) return;
    CGFloat width = MAX(kHoopPaletteWidth, MIN(680.0, [message.body[@"width"] doubleValue] ?: kHoopPaletteWidth));
    CGFloat height = MAX(420.0, MIN(560.0, [message.body[@"height"] doubleValue] ?: kHoopPaletteHeight));
    NSRect frame = self.window.frame;
    frame.size.width = width;
    frame.size.height = height;
    [self.window setFrame:frame display:YES animate:NO];
    [self placeCenteredOnActiveScreen:self.window];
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
    replyHandler(nil, @"无法复制这段内容。");
    return;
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
  NSString *html = [NSString stringWithFormat:@"<!doctype html><meta name='color-scheme' content='dark'><style>body{margin:0;padding:24px;background:transparent;color:rgba(255,255,255,.9);font:13px -apple-system}strong{display:block;margin-bottom:8px}p{opacity:.7;line-height:1.6}button{padding:8px 14px;font:inherit;cursor:pointer;border-radius:7px;border:1px solid rgba(255,255,255,.15);background:rgba(255,255,255,.08);color:#fff}</style><strong>Hoop 服务已停止</strong><p>%@</p><button onclick=\"window.webkit.messageHandlers.restart.postMessage({})\">重新连接</button>", escaped];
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

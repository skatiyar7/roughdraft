// Native macOS shell for Roughdraft.
//
// A thin AppKit app: one window (or tab) per Markdown file, each hosting a
// WKWebView that points at the local Roughdraft server. File handling goes
// through macOS (Finder "Open With", default app, `open -a`), and the server is
// started and reused through the repo's own CLI.
//
// Build with macos/install-mac-app.sh. REPO_ROOT and NODE_PATH come from the
// app's Info.plist (RoughdraftRepoRoot, RoughdraftNodePath).

import Cocoa
import WebKit

// MARK: - CLI bridge

enum CLI {
    static var repoRoot: String {
        Bundle.main.object(forInfoDictionaryKey: "RoughdraftRepoRoot") as? String ?? ""
    }

    static var nodePath: String {
        let configured = Bundle.main.object(forInfoDictionaryKey: "RoughdraftNodePath") as? String ?? ""
        let candidates = [configured, "/opt/homebrew/bin/node", "/usr/local/bin/node"]
        return candidates.first { FileManager.default.isExecutableFile(atPath: $0) } ?? configured
    }

    /// Runs the repo CLI and returns trimmed stdout+stderr. Output goes to a temp
    /// file rather than a pipe: `start` leaves a server running that could keep a
    /// pipe open and block the read forever.
    static func run(_ args: [String]) -> (status: Int32, output: String) {
        let script = repoRoot + "/packages/server/bin/roughdraft.mjs"
        let outURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("roughdraft-app-\(UUID().uuidString).log")
        FileManager.default.createFile(atPath: outURL.path, contents: nil)
        defer { try? FileManager.default.removeItem(at: outURL) }

        guard let handle = try? FileHandle(forWritingTo: outURL) else { return (1, "cannot create log file") }
        let task = Process()
        task.executableURL = URL(fileURLWithPath: nodePath)
        task.arguments = [script] + args
        var env = ProcessInfo.processInfo.environment
        let nodeDir = (nodePath as NSString).deletingLastPathComponent
        env["PATH"] = nodeDir + ":/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
        task.environment = env
        task.standardOutput = handle
        task.standardError = handle
        task.standardInput = FileHandle.nullDevice
        do { try task.run() } catch { return (1, "failed to launch node: \(error.localizedDescription)") }
        task.waitUntilExit()
        try? handle.close()
        let text = (try? String(contentsOf: outURL, encoding: .utf8)) ?? ""
        return (task.terminationStatus, text.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    static func lastURL(in text: String) -> URL? {
        for line in text.split(separator: "\n").reversed() {
            let candidate = line.trimmingCharacters(in: .whitespaces)
            if let range = candidate.range(of: #"https?://\S+"#, options: .regularExpression),
               let url = URL(string: String(candidate[range])) {
                return url
            }
        }
        return nil
    }

    static func homeURL() -> Result<URL, AppError> {
        let result = run(["start"])
        if let url = lastURL(in: result.output), result.status == 0 {
            var parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
            parts?.path = "/"
            return .success(parts?.url ?? url)
        }
        return .failure(AppError(message: result.output.isEmpty ? "roughdraft start failed" : result.output))
    }

    static func documentURL(path: String) -> Result<URL, AppError> {
        let result = run(["open", path, "--no-open", "--no-watch", "--print-url"])
        if let url = lastURL(in: result.output), result.status == 0 {
            return .success(url)
        }
        return .failure(AppError(message: result.output.isEmpty ? "roughdraft open failed" : result.output))
    }
}

struct AppError: Error {
    let message: String
}

// MARK: - View options

/// Reading and editing preferences, shared by every window and saved in
/// UserDefaults. The page side lives in view-options.js.
final class ViewOptions {
    static let shared = ViewOptions()
    private let defaults = UserDefaults.standard

    static let widths: [(id: String, title: String)] = [
        ("default", "Default"), ("wide", "Wide"), ("wider", "Wider (80%)"), ("full", "Full Width (95%)"),
    ]
    static let themes: [(id: String, title: String)] = [
        ("system", "Match System"), ("day", "Day"), ("night", "Night"),
        ("paper", "Paper"), ("sepia", "Sepia"), ("dusk", "Dusk"),
    ]
    static let fonts: [(id: String, title: String)] = [
        ("sans", "Sans Serif"), ("serif", "Serif"), ("mono", "Monospace"),
    ]
    static let lineSpacings: [(id: String, title: String)] = [
        ("compact", "Compact"), ("normal", "Normal"), ("relaxed", "Relaxed"),
    ]
    static let defaultFontSize = 16
    static let fontSizeRange = 11...28

    private func string(_ key: String, _ fallback: String) -> String { defaults.string(forKey: key) ?? fallback }

    var width: String { get { string("viewWidth", "default") } set { defaults.set(newValue, forKey: "viewWidth") } }
    var theme: String { get { string("viewTheme", "system") } set { defaults.set(newValue, forKey: "viewTheme") } }
    var font: String { get { string("viewFont", "sans") } set { defaults.set(newValue, forKey: "viewFont") } }
    var lineSpacing: String { get { string("viewLineSpacing", "normal") } set { defaults.set(newValue, forKey: "viewLineSpacing") } }
    /// 0 means the web app's own size.
    var fontSize: Int { get { defaults.integer(forKey: "viewFontSize") } set { defaults.set(newValue, forKey: "viewFontSize") } }
    var focus: Bool { get { defaults.bool(forKey: "viewFocus") } set { defaults.set(newValue, forKey: "viewFocus") } }
    /// Label written as `by` on the user's comments and suggestions. Empty means "user".
    var author: String { get { string("authorName", "") } set { defaults.set(newValue, forKey: "authorName") } }

    /// Day, Paper and Sepia force a light page; Night and Dusk a dark one.
    var appearance: NSAppearance? {
        switch theme {
        case "day", "paper", "sepia": return NSAppearance(named: .aqua)
        case "night", "dusk": return NSAppearance(named: .darkAqua)
        default: return nil
        }
    }

    var applyCall: String {
        let payload: [String: Any] = [
            "width": width, "theme": theme, "font": font,
            "lineSpacing": lineSpacing, "fontSize": fontSize, "focus": focus,
        ]
        let data = (try? JSONSerialization.data(withJSONObject: payload)) ?? Data("{}".utf8)
        let json = String(data: data, encoding: .utf8) ?? "{}"
        // JSON-encode the author inside an array so any character is safely quoted.
        let authorData = (try? JSONSerialization.data(withJSONObject: [author])) ?? Data("[\"\"]".utf8)
        let authorJSON = String(data: authorData, encoding: .utf8) ?? "[\"\"]"
        return "window.__roughdraftAuthor = \(authorJSON)[0];"
            + "window.__roughdraftApplyViewOptions && window.__roughdraftApplyViewOptions(\(json));"
    }

    static let pageScript: String = {
        guard let url = Bundle.main.url(forResource: "view-options", withExtension: "js"),
              let source = try? String(contentsOf: url, encoding: .utf8) else { return "" }
        return source
    }()
}

// MARK: - Document window

final class DocumentWindowController: NSObject, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    let window: NSWindow
    let webView: WKWebView
    /// The tab whose link opened this one; "Go to Source Document" and closing
    /// the tab both lead back to it.
    weak var opener: DocumentWindowController?
    var onClose: ((DocumentWindowController, Bool) -> Void)?
    /// The set of open documents, or the selected one, may have changed.
    var onTabsChanged: (() -> Void)?
    /// (target path, fragment, open in background, source tab)
    var onOpenLink: ((String, String?, Bool, DocumentWindowController) -> Void)?
    private let initialPath: String?
    var isHome: Bool { initialPath == nil }
    private var titleObservation: NSKeyValueObservation?

    init(path: String?, url: URL, fallbackTitle: String) {
        initialPath = path

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.userContentController.addUserScript(WKUserScript(
            source: ViewOptions.pageScript + "\n" + ViewOptions.shared.applyCall,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))
        webView = WKWebView(frame: .zero, configuration: config)
        webView.allowsBackForwardNavigationGestures = true

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1180, height: 820),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = fallbackTitle
        window.contentView = webView
        window.tabbingMode = .preferred
        window.tabbingIdentifier = "roughdraft"
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 520, height: 400)
        window.appearance = ViewOptions.shared.appearance
        window.setFrameAutosaveName("RoughdraftDocumentWindow")

        super.init()

        window.delegate = self
        webView.navigationDelegate = self
        webView.uiDelegate = self
        titleObservation = webView.observe(\.title, options: [.new]) { [weak self] view, _ in
            guard let self, let title = view.title, !title.isEmpty else { return }
            self.window.title = (title as NSString).lastPathComponent
            self.updateProxy()
        }
        updateProxy()
        webView.load(URLRequest(url: url))
    }

    /// Places the window: as a tab right after `host`, or as its own window.
    /// A background tab is added without being selected.
    func attach(to host: NSWindow?, select: Bool) {
        if let host, host !== window {
            host.addTabbedWindow(window, ordered: .above)
            if select { focus() }
        } else {
            if !window.setFrameUsingName("RoughdraftDocumentWindow") { window.center() }
            focus()
        }
    }

    func focus() {
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
    }

    /// The Markdown file this tab shows now. Read from the live page URL, so it
    /// stays right when the page itself moves to another document.
    var filePath: String? {
        if let url = webView.url, DocumentWindowController.isLocal(url) {
            return DocumentWindowController.documentPath(in: url)
        }
        return initialPath
    }

    static func isLocal(_ url: URL) -> Bool {
        let host = url.host ?? ""
        return host == "localhost" || host == "127.0.0.1" || host == "::1"
    }

    /// The absolute Markdown path a local Roughdraft URL points at, if any.
    /// Handles both `/?path=/abs/file.md` and `/abs/file.md`.
    static func documentPath(in url: URL) -> String? {
        guard isLocal(url) else { return nil }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedQueryItems
        // The web app writes the query with URLSearchParams, which encodes a space as "+".
        var raw = items?.first { $0.name == "path" }?.value?
            .replacingOccurrences(of: "+", with: "%20").removingPercentEncoding
        if raw == nil, url.path.count > 1, !url.path.hasPrefix("/api") { raw = url.path }
        guard let path = raw, path.hasPrefix("/") else { return nil }
        let ext = (path as NSString).pathExtension.lowercased()
        guard ["md", "markdown", "mdown", "mkd"].contains(ext) else { return nil }
        return (path as NSString).standardizingPath
    }

    /// Title-bar file icon (Cmd-click it for the folder path) and tab tooltip.
    private func updateProxy() {
        let path = filePath
        window.representedURL = path.map { URL(fileURLWithPath: $0) }
        window.tab.toolTip = path
        onTabsChanged?()
    }

    func windowDidBecomeKey(_ notification: Notification) {
        onTabsChanged?()
    }

    /// Pushes the current view options into the page and the window chrome.
    func applyViewOptions() {
        window.appearance = ViewOptions.shared.appearance
        webView.evaluateJavaScript(ViewOptions.shared.applyCall, completionHandler: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        applyViewOptions()
        updateProxy()
    }

    func find(_ query: String, backwards: Bool) {
        let config = WKFindConfiguration()
        config.backwards = backwards
        config.wraps = true
        config.caseSensitive = false
        webView.find(query, configuration: config) { result in
            if !result.matchFound { NSSound.beep() }
        }
    }

    func printDocument() {
        let operation = webView.printOperation(with: NSPrintInfo.shared)
        operation.view?.frame = webView.bounds
        operation.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
    }

    func windowWillClose(_ notification: Notification) {
        onClose?(self, window.isKeyWindow)
    }

    // A clicked link to another Markdown document opens in a new tab, so the
    // source document stays where it is. External links leave the app; any
    // other localhost navigation stays in this tab.
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else { return decisionHandler(.cancel) }
        let clicked = navigationAction.navigationType == .linkActivated || navigationAction.targetFrame == nil
        if clicked, let target = DocumentWindowController.documentPath(in: url), target != filePath {
            let background = navigationAction.modifierFlags.contains(.shift)
            onOpenLink?(target, url.fragment, background, self)
            return decisionHandler(.cancel)
        }
        let isLocal = DocumentWindowController.isLocal(url) || url.scheme == "about"
        if isLocal || url.scheme == "blob" || url.scheme == "data" {
            return decisionHandler(.allow)
        }
        if navigationAction.navigationType == .linkActivated || navigationAction.targetFrame == nil {
            NSWorkspace.shared.open(url)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url {
            if let target = DocumentWindowController.documentPath(in: url), target != filePath {
                onOpenLink?(target, url.fragment, navigationAction.modifierFlags.contains(.shift), self)
            } else if DocumentWindowController.isLocal(url) {
                webView.load(navigationAction.request)
            } else {
                NSWorkspace.shared.open(url)
            }
        }
        return nil
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showLoadError(error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showLoadError(error)
    }

    private func showLoadError(_ error: Error) {
        let nsError = error as NSError
        if nsError.code == NSURLErrorCancelled { return }
        let html = """
        <body style="font: 15px -apple-system; padding: 40px; color: #444">
        <h2>Roughdraft server unreachable</h2>
        <p>\(nsError.localizedDescription)</p>
        <p>Close this window and reopen the file, or run <code>roughdraft start</code>.</p>
        </body>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    // JS dialogs: WKWebView drops these silently unless the host implements them.
    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = message
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = prompt
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) {
            completionHandler($0 == .alertFirstButtonReturn ? field.stringValue : nil)
        }
    }

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }
}

// MARK: - App delegate

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation {
    private var controllers: [DocumentWindowController] = []
    /// Paths of closed tabs, newest last, for Reopen Closed Tab.
    private var closedPaths: [String] = []
    private let worker = DispatchQueue(label: "roughdraft.cli")
    private var receivedFiles = false
    private var isRestoringTabs = false
    private static let openTabsKey = "openTabs"
    private static let selectedTabKey = "selectedTab"
    private var lastFindQuery = ""

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        NSApp.activate(ignoringOtherApps: true)
        if restoreTabs() { return }
        // If macOS launched us to open files, the open event arrives right after
        // launch; only show the home page when nothing else showed up.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
            guard let self, !self.receivedFiles, self.controllers.isEmpty else { return }
            self.openHome()
        }
    }

    func applicationWillTerminate(_ notification: Notification) { saveTabs() }

    // MARK: Tabs kept between launches

    /// Open documents in tab-bar order, one window after another.
    private func openTabPaths() -> [String] {
        var seen = Set<ObjectIdentifier>()
        var paths: [String] = []
        for controller in controllers {
            for window in controller.window.tabbedWindows ?? [controller.window] {
                guard seen.insert(ObjectIdentifier(window)).inserted,
                      let path = controllers.first(where: { $0.window === window })?.filePath else { continue }
                paths.append(path)
            }
        }
        return paths
    }

    private func saveTabs() {
        // With nothing open the last saved set stays: closing the whole window
        // quits the app, and the next launch should bring those tabs back.
        guard !isRestoringTabs else { return }
        let paths = openTabPaths()
        guard !paths.isEmpty else { return }
        UserDefaults.standard.set(paths, forKey: Self.openTabsKey)
        if let selected = activeController()?.filePath {
            UserDefaults.standard.set(selected, forKey: Self.selectedTabKey)
        }
    }

    /// Reopens the documents that were open last time, in the same order.
    /// Returns false when there is nothing to restore.
    private func restoreTabs() -> Bool {
        let paths = (UserDefaults.standard.stringArray(forKey: Self.openTabsKey) ?? [])
            .filter { FileManager.default.fileExists(atPath: $0) }
        guard !paths.isEmpty else { return false }
        let selected = UserDefaults.standard.string(forKey: Self.selectedTabKey)
        isRestoringTabs = true
        worker.async {
            let results = paths.map { ($0, CLI.documentURL(path: $0)) }
            DispatchQueue.main.async {
                var failure: AppError?
                var previous: NSWindow?
                for (path, result) in results {
                    switch result {
                    case .success(let url):
                        if self.controller(forPath: path) != nil { continue }
                        self.present(path: path, url: url, title: (path as NSString).lastPathComponent,
                                     opener: nil, background: true, after: previous)
                        previous = self.controllers.last?.window
                    case .failure(let error): failure = error
                    }
                }
                // A file opened from Finder at launch keeps the focus.
                if !self.receivedFiles {
                    selected.flatMap { self.controller(forPath: $0) }?.focus()
                }
                self.isRestoringTabs = false
                if let failure, self.controllers.isEmpty { self.fail(failure) } else { self.saveTabs() }
            }
        }
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func application(_ application: NSApplication, open urls: [URL]) {
        receivedFiles = true
        for url in urls where url.isFileURL { openDocument(path: url.path) }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { openHome() }
        return true
    }

    // MARK: Opening

    private func controller(forPath path: String) -> DocumentWindowController? {
        controllers.first { $0.filePath == path }
    }

    func openHome() {
        if let existing = controllers.first(where: { $0.isHome && $0.filePath == nil }) { existing.focus(); return }
        worker.async {
            let result = CLI.homeURL()
            DispatchQueue.main.async {
                switch result {
                case .success(let url): self.present(path: nil, url: url, title: "Roughdraft", opener: nil, background: false)
                case .failure(let error): self.fail(error)
                }
            }
        }
    }

    /// Opens a document in a tab, or selects its tab when it is already open.
    /// `opener` is set when a link in another document asked for it.
    func openDocument(path: String, fragment: String? = nil,
                      from opener: DocumentWindowController? = nil, background: Bool = false) {
        let standardized = (path as NSString).standardizingPath
        if let existing = controller(forPath: standardized) {
            if !background { existing.focus() }
            return
        }
        if opener != nil, !FileManager.default.fileExists(atPath: standardized) {
            let alert = NSAlert()
            alert.alertStyle = .warning
            alert.messageText = "Linked document not found"
            alert.informativeText = standardized
            alert.runModal()
            return
        }
        worker.async {
            let result = CLI.documentURL(path: standardized)
            DispatchQueue.main.async {
                switch result {
                case .success(var url):
                    if let fragment, !fragment.isEmpty,
                       var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) {
                        parts.fragment = fragment
                        url = parts.url ?? url
                    }
                    self.present(path: standardized, url: url, title: (standardized as NSString).lastPathComponent,
                                 opener: opener, background: background)
                case .failure(let error): self.fail(error)
                }
            }
        }
    }

    private func present(path: String?, url: URL, title: String,
                         opener: DocumentWindowController?, background: Bool,
                         after previous: NSWindow? = nil) {
        if let path, let existing = controller(forPath: path) {
            if !background { existing.focus() }
            return
        }
        let controller = DocumentWindowController(path: path, url: url, fallbackTitle: title)
        controller.opener = opener
        controller.onOpenLink = { [weak self] target, fragment, inBackground, source in
            self?.openDocument(path: target, fragment: fragment, from: source, background: inBackground)
        }
        controller.onClose = { [weak self] closed, wasFront in self?.didClose(closed, wasFront: wasFront) }
        // A linked document goes right after its source tab; anything else joins the front window.
        let host = previous ?? opener?.window ?? activeController()?.window ?? controllers.last?.window
        controllers.append(controller)
        controller.attach(to: host, select: !background)
        controller.onTabsChanged = { [weak self] in self?.saveTabs() }
        saveTabs()
        if !background { NSApp.activate(ignoringOtherApps: true) }
    }

    private func didClose(_ closed: DocumentWindowController, wasFront: Bool) {
        controllers.removeAll { $0 === closed }
        if let path = closed.filePath {
            closedPaths.removeAll { $0 == path }
            closedPaths.append(path)
            if closedPaths.count > 20 { closedPaths.removeFirst() }
        }
        // Saved a moment later, so that closing a whole window (which quits)
        // does not strip the set down tab by tab.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in self?.saveTabs() }
        // Closing a tab that a link opened returns to the document it came from.
        if wasFront, let source = closed.opener, controllers.contains(where: { $0 === source }) {
            DispatchQueue.main.async { source.focus() }
        }
    }

    private func fail(_ error: AppError) {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "Roughdraft could not open"
        alert.informativeText = error.message
        alert.runModal()
        if controllers.isEmpty { NSApp.terminate(nil) }
    }

    // MARK: Menu actions

    @objc func openDocumentPanel(_ sender: Any?) {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = []
        panel.allowsOtherFileTypes = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = true
        panel.message = "Choose a Markdown file"
        if panel.runModal() == .OK {
            receivedFiles = true
            panel.urls.forEach { openDocument(path: $0.path) }
        }
    }

    private func activeController() -> DocumentWindowController? {
        guard let window = NSApp.keyWindow ?? NSApp.mainWindow else { return nil }
        return controllers.first { $0.window === window }
    }

    @objc func reloadPage(_ sender: Any?) { activeController()?.webView.reload() }
    @objc func zoomIn(_ sender: Any?) { activeController().map { $0.webView.pageZoom += 0.1 } }
    @objc func zoomOut(_ sender: Any?) { activeController().map { $0.webView.pageZoom = max(0.4, $0.webView.pageZoom - 0.1) } }
    @objc func zoomReset(_ sender: Any?) { activeController()?.webView.pageZoom = 1.0 }

    // MARK: Navigation

    @objc func goBack(_ sender: Any?) { activeController()?.webView.goBack() }
    @objc func goForward(_ sender: Any?) { activeController()?.webView.goForward() }

    private func sourceController() -> DocumentWindowController? {
        guard let source = activeController()?.opener else { return nil }
        return controllers.contains { $0 === source } ? source : nil
    }

    @objc func goToSource(_ sender: Any?) { sourceController()?.focus() }

    private func lastClosedPath() -> String? {
        closedPaths.last { path in
            controller(forPath: path) == nil && FileManager.default.fileExists(atPath: path)
        }
    }

    @objc func reopenClosedTab(_ sender: Any?) {
        guard let path = lastClosedPath() else { return }
        closedPaths.removeAll { $0 == path }
        openDocument(path: path)
    }

    // MARK: View options

    private func applyViewOptionsEverywhere() {
        controllers.forEach { $0.applyViewOptions() }
    }

    @objc func setWidth(_ sender: NSMenuItem) {
        ViewOptions.shared.width = sender.representedObject as? String ?? "default"
        applyViewOptionsEverywhere()
    }

    @objc func setTheme(_ sender: NSMenuItem) {
        ViewOptions.shared.theme = sender.representedObject as? String ?? "system"
        applyViewOptionsEverywhere()
    }

    @objc func setFont(_ sender: NSMenuItem) {
        ViewOptions.shared.font = sender.representedObject as? String ?? "sans"
        applyViewOptionsEverywhere()
    }

    @objc func setLineSpacing(_ sender: NSMenuItem) {
        ViewOptions.shared.lineSpacing = sender.representedObject as? String ?? "normal"
        applyViewOptionsEverywhere()
    }

    private func changeFontSize(by delta: Int) {
        let options = ViewOptions.shared
        let current = options.fontSize > 0 ? options.fontSize : ViewOptions.defaultFontSize
        let range = ViewOptions.fontSizeRange
        options.fontSize = min(range.upperBound, max(range.lowerBound, current + delta))
        applyViewOptionsEverywhere()
    }

    @objc func textLarger(_ sender: Any?) { changeFontSize(by: 1) }
    @objc func textSmaller(_ sender: Any?) { changeFontSize(by: -1) }
    @objc func textDefaultSize(_ sender: Any?) {
        ViewOptions.shared.fontSize = 0
        applyViewOptionsEverywhere()
    }

    @objc func toggleFocus(_ sender: Any?) {
        ViewOptions.shared.focus.toggle()
        applyViewOptionsEverywhere()
    }

    @objc func toggleAlwaysOnTop(_ sender: Any?) {
        guard let window = activeController()?.window else { return }
        window.level = window.level == .floating ? .normal : .floating
    }

    @objc func resetViewOptions(_ sender: Any?) {
        let options = ViewOptions.shared
        options.width = "default"; options.theme = "system"; options.font = "sans"
        options.lineSpacing = "normal"; options.fontSize = 0; options.focus = false
        controllers.forEach { $0.webView.pageZoom = 1.0 }
        applyViewOptionsEverywhere()
    }

    @objc func setAuthorName(_ sender: Any?) {
        let alert = NSAlert()
        alert.messageText = "Author name"
        alert.informativeText = "Written as \"by\" on your comments and suggested changes. Leave empty to use \"user\". Applies to new feedback only."
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
        field.stringValue = ViewOptions.shared.author
        field.placeholderString = "user"
        alert.accessoryView = field
        alert.addButton(withTitle: "Save")
        alert.addButton(withTitle: "Cancel")
        alert.window.initialFirstResponder = field
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        ViewOptions.shared.author = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        applyViewOptionsEverywhere()
    }

    // MARK: Find, print, file

    @objc func findInPage(_ sender: Any?) {
        guard let controller = activeController() else { return }
        let alert = NSAlert()
        alert.messageText = "Find in document"
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
        field.stringValue = lastFindQuery
        alert.accessoryView = field
        alert.addButton(withTitle: "Find")
        alert.addButton(withTitle: "Cancel")
        alert.window.initialFirstResponder = field
        alert.beginSheetModal(for: controller.window) { [weak self] response in
            guard response == .alertFirstButtonReturn, !field.stringValue.isEmpty else { return }
            self?.lastFindQuery = field.stringValue
            controller.find(field.stringValue, backwards: false)
        }
    }

    @objc func findNext(_ sender: Any?) {
        guard !lastFindQuery.isEmpty else { return findInPage(sender) }
        activeController()?.find(lastFindQuery, backwards: false)
    }

    @objc func findPrevious(_ sender: Any?) {
        guard !lastFindQuery.isEmpty else { return findInPage(sender) }
        activeController()?.find(lastFindQuery, backwards: true)
    }

    @objc func printDocument(_ sender: Any?) { activeController()?.printDocument() }

    /// Opens the web app's History panel (git checkpoints and diffs) for this tab.
    @objc func showHistory(_ sender: Any?) {
        activeController()?.webView.evaluateJavaScript(
            "window.__roughdraftShowHistory ? (window.__roughdraftShowHistory(), true) : false"
        ) { result, _ in
            if (result as? Bool) != true { NSSound.beep() }
        }
    }

    @objc func revealInFinder(_ sender: Any?) {
        guard let path = activeController()?.filePath else { return }
        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
    }

    @objc func copyFilePath(_ sender: Any?) {
        guard let path = activeController()?.filePath else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(path, forType: .string)
    }

    func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        let options = ViewOptions.shared
        let id = menuItem.representedObject as? String
        switch menuItem.action {
        case #selector(setWidth(_:)): menuItem.state = id == options.width ? .on : .off
        case #selector(setTheme(_:)): menuItem.state = id == options.theme ? .on : .off
        case #selector(setFont(_:)): menuItem.state = id == options.font ? .on : .off
        case #selector(setLineSpacing(_:)): menuItem.state = id == options.lineSpacing ? .on : .off
        case #selector(toggleFocus(_:)): menuItem.state = options.focus ? .on : .off
        case #selector(toggleAlwaysOnTop(_:)):
            menuItem.state = activeController()?.window.level == .floating ? .on : .off
            return activeController() != nil
        case #selector(goBack(_:)): return activeController()?.webView.canGoBack ?? false
        case #selector(goForward(_:)): return activeController()?.webView.canGoForward ?? false
        case #selector(goToSource(_:)): return sourceController() != nil
        case #selector(reopenClosedTab(_:)): return lastClosedPath() != nil
        case #selector(revealInFinder(_:)), #selector(copyFilePath(_:)), #selector(showHistory(_:)):
            return activeController()?.filePath != nil
        case #selector(findInPage(_:)), #selector(findNext(_:)), #selector(findPrevious(_:)),
             #selector(printDocument(_:)), #selector(reloadPage(_:)),
             #selector(zoomIn(_:)), #selector(zoomOut(_:)), #selector(zoomReset(_:)):
            return activeController() != nil
        default: break
        }
        return true
    }

    // MARK: Menu

    private func buildMenu() {
        let main = NSMenu()
        NSApp.mainMenu = main

        func submenu(_ title: String) -> NSMenu {
            let item = NSMenuItem()
            main.addItem(item)
            let menu = NSMenu(title: title)
            item.submenu = menu
            return menu
        }

        let app = submenu("Roughdraft")
        app.addItem(withTitle: "About Roughdraft", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "Author Name…", action: #selector(setAuthorName(_:)), keyEquivalent: "").target = self
        app.addItem(.separator())
        app.addItem(withTitle: "Hide Roughdraft", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = app.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        app.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "Quit Roughdraft", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        let file = submenu("File")
        let open = file.addItem(withTitle: "Open…", action: #selector(openDocumentPanel(_:)), keyEquivalent: "o")
        open.target = self
        file.addItem(.separator())
        let reveal = file.addItem(withTitle: "Reveal in Finder", action: #selector(revealInFinder(_:)), keyEquivalent: "r")
        reveal.keyEquivalentModifierMask = [.command, .shift]
        reveal.target = self
        let copyPath = file.addItem(withTitle: "Copy File Path", action: #selector(copyFilePath(_:)), keyEquivalent: "c")
        copyPath.keyEquivalentModifierMask = [.command, .option]
        copyPath.target = self
        file.addItem(withTitle: "Show History…", action: #selector(showHistory(_:)), keyEquivalent: "y").target = self
        file.addItem(.separator())
        file.addItem(withTitle: "Print…", action: #selector(printDocument(_:)), keyEquivalent: "p").target = self
        file.addItem(.separator())
        file.addItem(withTitle: "Close Tab", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let reopen = file.addItem(withTitle: "Reopen Closed Tab", action: #selector(reopenClosedTab(_:)), keyEquivalent: "t")
        reopen.keyEquivalentModifierMask = [.command, .shift]
        reopen.target = self

        let edit = submenu("Edit")
        edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        edit.addItem(.separator())
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        edit.addItem(.separator())
        edit.addItem(withTitle: "Find…", action: #selector(findInPage(_:)), keyEquivalent: "f").target = self
        edit.addItem(withTitle: "Find Next", action: #selector(findNext(_:)), keyEquivalent: "g").target = self
        let findPrev = edit.addItem(withTitle: "Find Previous", action: #selector(findPrevious(_:)), keyEquivalent: "g")
        findPrev.keyEquivalentModifierMask = [.command, .shift]
        findPrev.target = self

        let view = submenu("View")
        func choices(_ title: String, _ options: [(id: String, title: String)], _ action: Selector,
                     keys: [String: String] = [:]) {
            let item = view.addItem(withTitle: title, action: nil, keyEquivalent: "")
            let menu = NSMenu(title: title)
            for option in options {
                let entry = menu.addItem(withTitle: option.title, action: action, keyEquivalent: keys[option.id] ?? "")
                entry.representedObject = option.id
                entry.target = self
            }
            item.submenu = menu
        }

        choices("Page Width", ViewOptions.widths, #selector(setWidth(_:)), keys: ["default": "1", "wide": "2", "wider": "3", "full": "4"])
        choices("Theme", ViewOptions.themes, #selector(setTheme(_:)))
        choices("Font", ViewOptions.fonts, #selector(setFont(_:)))
        choices("Line Spacing", ViewOptions.lineSpacings, #selector(setLineSpacing(_:)))
        view.addItem(.separator())
        let larger = view.addItem(withTitle: "Larger Text", action: #selector(textLarger(_:)), keyEquivalent: "+")
        larger.keyEquivalentModifierMask = [.command, .option]
        larger.target = self
        let smaller = view.addItem(withTitle: "Smaller Text", action: #selector(textSmaller(_:)), keyEquivalent: "-")
        smaller.keyEquivalentModifierMask = [.command, .option]
        smaller.target = self
        let defaultSize = view.addItem(withTitle: "Default Text Size", action: #selector(textDefaultSize(_:)), keyEquivalent: "0")
        defaultSize.keyEquivalentModifierMask = [.command, .option]
        defaultSize.target = self
        view.addItem(.separator())
        view.addItem(withTitle: "Zoom Page In", action: #selector(zoomIn(_:)), keyEquivalent: "+").target = self
        view.addItem(withTitle: "Zoom Page Out", action: #selector(zoomOut(_:)), keyEquivalent: "-").target = self
        view.addItem(withTitle: "Actual Page Size", action: #selector(zoomReset(_:)), keyEquivalent: "0").target = self
        view.addItem(.separator())
        let focus = view.addItem(withTitle: "Focus Mode", action: #selector(toggleFocus(_:)), keyEquivalent: "f")
        focus.keyEquivalentModifierMask = [.command, .shift]
        focus.target = self
        let onTop = view.addItem(withTitle: "Keep Window on Top", action: #selector(toggleAlwaysOnTop(_:)), keyEquivalent: "t")
        onTop.keyEquivalentModifierMask = [.command, .option]
        onTop.target = self
        view.addItem(.separator())
        view.addItem(withTitle: "Reset View Options", action: #selector(resetViewOptions(_:)), keyEquivalent: "").target = self
        view.addItem(withTitle: "Reload", action: #selector(reloadPage(_:)), keyEquivalent: "r").target = self
        view.addItem(.separator())
        let fullScreen = view.addItem(withTitle: "Enter Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullScreen.keyEquivalentModifierMask = [.command, .control]

        let go = submenu("Go")
        go.addItem(withTitle: "Back", action: #selector(goBack(_:)), keyEquivalent: "[").target = self
        go.addItem(withTitle: "Forward", action: #selector(goForward(_:)), keyEquivalent: "]").target = self
        go.addItem(.separator())
        let source = go.addItem(withTitle: "Go to Source Document", action: #selector(goToSource(_:)),
                                keyEquivalent: String(UnicodeScalar(NSUpArrowFunctionKey)!))
        source.keyEquivalentModifierMask = [.command, .option]
        source.target = self
        go.addItem(.separator())
        let previousTab = go.addItem(withTitle: "Show Previous Tab", action: #selector(NSWindow.selectPreviousTab(_:)), keyEquivalent: "{")
        previousTab.keyEquivalentModifierMask = [.command]
        let nextTab = go.addItem(withTitle: "Show Next Tab", action: #selector(NSWindow.selectNextTab(_:)), keyEquivalent: "}")
        nextTab.keyEquivalentModifierMask = [.command]
        let allTabs = go.addItem(withTitle: "Show All Tabs", action: #selector(NSWindow.toggleTabOverview(_:)), keyEquivalent: "\\")
        allTabs.keyEquivalentModifierMask = [.command, .shift]

        let windowMenu = submenu("Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(.separator())
        windowMenu.addItem(withTitle: "Move Tab to New Window", action: #selector(NSWindow.moveTabToNewWindow(_:)), keyEquivalent: "")
        windowMenu.addItem(withTitle: "Merge All Windows", action: #selector(NSWindow.mergeAllWindows(_:)), keyEquivalent: "")
        windowMenu.addItem(.separator())
        windowMenu.addItem(withTitle: "Bring All to Front", action: #selector(NSApplication.arrangeInFront(_:)), keyEquivalent: "")
        NSApp.windowsMenu = windowMenu
    }
}

let application = NSApplication.shared
let delegate = AppDelegate()
application.delegate = delegate
application.setActivationPolicy(.regular)
application.run()

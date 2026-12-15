import UIKit
import WebKit
import AVKit
import AVFoundation
#if canImport(GoogleCast)
import GoogleCast
#endif

/// Houdt de berichten-koppeling zwak vast (anders houdt WebKit de controller vast).
final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

/// De schermen zijn HTML/JS (map "web"); netwerk en afspelen doet iOS zelf.
final class WebViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, AVPlayerViewControllerDelegate {

    private var web: WKWebView!
    private var playerVC: AVPlayerViewController?
    private var player: AVPlayer?
    private var currentKey = ""
    private var timeObserver: Any?
    private var statusObservation: NSKeyValueObservation?
    private var endObserver: NSObjectProtocol?
    private var closeTimer: Timer?
    private var inPiP = false
    #if canImport(MobileVLCKit)
    private var vlcVC: VLCPlayerViewController?
    #endif
    private var lastPlay: [String: Any]?
    #if canImport(GoogleCast)
    private var castEnded = false
    private var lastCastReport = Date.distantPast
    #endif

    /// Formaten die de iPhone-speler niet kan: die gaan naar VLC
    private static let vlcExtensions: Set<String> = ["mkv", "avi", "wmv", "flv", "webm", "mpg", "mpeg", "divx", "xvid", "ogv", "3gp"]
    private let bg = UIColor(red: 0.04, green: 0.06, blue: 0.09, alpha: 1)

    // MARK: - opbouw

    override func loadView() {
        let ucc = WKUserContentController()
        let handler = WeakHandler(self)
        ucc.add(handler, name: "http")
        ucc.add(handler, name: "play")
        ucc.add(handler, name: "haptic")
        ucc.add(handler, name: "prefs")

        let cfg = WKWebViewConfiguration()
        cfg.userContentController = ucc
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.allowsAirPlayForMediaPlayback = true

        let wv = WKWebView(frame: .zero, configuration: cfg)
        // meegroeien met de Chromecast-houder, anders blijft hij op zijn eerste (te kleine) maat staan
        wv.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        wv.isOpaque = false
        wv.backgroundColor = bg
        wv.scrollView.backgroundColor = bg
        wv.scrollView.bounces = false
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        wv.navigationDelegate = self
        web = wv
        view = wv
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        if let url = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "web") {
            web.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        }
        #if canImport(GoogleCast)
        GCKCastContext.sharedInstance().sessionManager.add(self)
        #endif
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    // MARK: - berichten uit JavaScript

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        switch message.name {
        case "http": fetch(body)
        case "play": play(body)
        case "haptic": haptic(body["type"] as? String ?? "light")
        case "prefs": savePrefs(body)
        default: break
        }
    }

    private func savePrefs(_ b: [String: Any]) {
        if let n = b["subSize"] as? NSNumber { SubStyle.size = n.intValue }
        if let n = b["subStyle"] as? NSNumber { SubStyle.style = n.intValue }
    }

    private func haptic(_ type: String) {
        switch type {
        case "select": UISelectionFeedbackGenerator().selectionChanged()
        case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
        case "warning": UINotificationFeedbackGenerator().notificationOccurred(.warning)
        case "medium": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
        }
    }

    /// Roept een JS-functie aan met JSON-veilige argumenten.
    private func callJS(_ fn: String, _ args: [Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: args),
              let json = String(data: data, encoding: .utf8) else { return }
        let js = "try { \(fn).apply(null, \(json)); } catch (e) {}"
        DispatchQueue.main.async { [weak self] in
            self?.web.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    // MARK: - netwerk (zonder CORS-beperkingen van de browser)

    private func fetch(_ b: [String: Any]) {
        let id = (b["id"] as? NSNumber)?.intValue ?? 0
        guard let s = b["url"] as? String, let url = URL(string: s) else {
            callJS("window.__httpDone", [id, 0, "", "Ongeldige URL"])
            return
        }
        var req = URLRequest(url: url)
        req.timeoutInterval = ((b["timeout"] as? NSNumber)?.doubleValue ?? 45000) / 1000
        req.setValue("StreamBox/1.0 (iPhone; iOS)", forHTTPHeaderField: "User-Agent")
        URLSession.shared.dataTask(with: req) { [weak self] data, response, error in
            guard let self = self else { return }
            if let error = error {
                self.callJS("window.__httpDone", [id, 0, "", error.localizedDescription])
                return
            }
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            var text = ""
            if let d = data {
                text = String(data: d, encoding: .utf8) ?? String(data: d, encoding: .isoLatin1) ?? ""
            }
            self.callJS("window.__httpDone", [id, code, text, NSNull()])
        }.resume()
    }

    // MARK: - afspelen (systeemspeler met AirPlay, ondertitels, audiosporen en beeld-in-beeld)

    private func play(_ b: [String: Any]) {
        guard let s = b["url"] as? String, let url = URL(string: s) else { return }
        let key = b["key"] as? String ?? ""
        let startMs = (b["startMs"] as? NSNumber)?.doubleValue ?? 0
        let title = b["title"] as? String ?? ""
        let subtitle = b["subtitle"] as? String ?? ""
        savePrefs(b)
        lastPlay = b

        #if canImport(GoogleCast)
        // verbonden met een Chromecast? dan daar afspelen
        if let session = GCKCastContext.sharedInstance().sessionManager.currentCastSession {
            castPlay(session, url: url, key: key, title: title, subtitle: subtitle, startMs: startMs,
                     live: (b["live"] as? NSNumber)?.boolValue ?? false)
            return
        }
        #endif

        #if canImport(MobileVLCKit)
        // live tv ook in de eigen speler: Chromecast-knop, zender vorige/volgende, audio, ondertitels
        let live = (b["live"] as? NSNumber)?.boolValue ?? false
        if live || WebViewController.vlcExtensions.contains(url.pathExtension.lowercased()) {
            playWithVLC(url: url, key: key, title: title, subtitle: subtitle, startMs: startMs, live: live,
                        hasPrev: (b["hasPrev"] as? NSNumber)?.boolValue ?? false,
                        hasNext: (b["hasNext"] as? NSNumber)?.boolValue ?? false)
            return
        }
        // komt van VLC? die eerst sluiten
        if let v = vlcVC {
            vlcVC = nil
            v.stopPlayback()
            v.dismiss(animated: false)
        }
        #else
        _ = title; _ = subtitle
        #endif

        removeItemObservers()
        currentKey = key

        let item = AVPlayerItem(url: url)
        item.textStyleRules = SubStyle.avRules()
        let p: AVPlayer
        if let existing = player {
            existing.replaceCurrentItem(with: item)
            p = existing
        } else {
            p = AVPlayer(playerItem: item)
            p.allowsExternalPlayback = true
            p.usesExternalPlaybackWhileExternalScreenIsActive = true
            player = p
        }
        if startMs > 1000 {
            p.seek(to: CMTime(seconds: startMs / 1000, preferredTimescale: 600))
        }

        // positie elke 5 seconden terugmelden (verder kijken)
        timeObserver = p.addPeriodicTimeObserver(forInterval: CMTime(seconds: 5, preferredTimescale: 1), queue: .main) { [weak self] _ in
            self?.reportPosition()
        }
        statusObservation = item.observe(\.status, options: [.new]) { [weak self] it, _ in
            if it.status == .failed {
                let msg = it.error?.localizedDescription ?? "Afspelen mislukt."
                DispatchQueue.main.async { self?.failed(msg) }
            }
        }
        endObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            guard let self = self else { return }
            self.callJS("window.__native.ended", [self.currentKey])
        }

        if let vc = playerVC, vc.presentingViewController != nil {
            // speler staat al open (bijv. volgende aflevering): gewoon doorgaan
            p.play()
        } else {
            let vc = AVPlayerViewController()
            vc.player = p
            vc.delegate = self
            vc.allowsPictureInPicturePlayback = true
            vc.modalPresentationStyle = .fullScreen
            playerVC = vc
            #if canImport(GoogleCast)
            addCastButton(to: vc)
            #endif
            present(vc, animated: true) { p.play() }
            startCloseWatch()
        }
    }

    // MARK: - VLC (voor .mkv e.d.)
    #if canImport(MobileVLCKit)

    private func playWithVLC(url: URL, key: String, title: String, subtitle: String, startMs: Double, live: Bool, hasPrev: Bool, hasNext: Bool) {
        // stond de iPhone-speler nog open? die eerst stoppen en sluiten
        if let vc = playerVC {
            closeTimer?.invalidate()
            closeTimer = nil
            player?.pause()
            removeItemObservers()
            player?.replaceCurrentItem(with: nil)
            playerVC = nil
            vc.dismiss(animated: false)
        }
        currentKey = key

        if let v = vlcVC, v.presentingViewController != nil {
            v.isLive = live
            v.hasPrev = hasPrev
            v.hasNext = hasNext
            v.load(url: url, title: title, subtitle: subtitle, startMs: startMs)   // volgende aflevering in dezelfde speler
            return
        }
        let v = VLCPlayerViewController(url: url, title: title, subtitle: subtitle, startMs: startMs)
        v.isLive = live
        v.hasPrev = hasPrev
        v.hasNext = hasNext
        v.onSubStyle = { [weak self] size, style in
            self?.callJS("window.__native.subStyle", [size, style])
        }
        v.onPrev = { [weak self] in
            guard let self = self else { return }
            self.callJS("window.__native.prev", [self.currentKey])
        }
        v.onNext = { [weak self] in
            guard let self = self else { return }
            self.callJS("window.__native.next", [self.currentKey])
        }
        v.onPosition = { [weak self] pos, dur in
            guard let self = self, !self.currentKey.isEmpty, dur > 0 else { return }
            self.callJS("window.__native.pos", [self.currentKey, pos, dur])
        }
        v.onEnded = { [weak self] in
            guard let self = self else { return }
            self.callJS("window.__native.ended", [self.currentKey])
        }
        v.onClose = { [weak self] pos, dur in
            guard let self = self else { return }
            if !self.currentKey.isEmpty && dur > 0 { self.callJS("window.__native.pos", [self.currentKey, pos, dur]) }
            self.vlcVC = nil
            self.callJS("window.__native.closed", [self.currentKey])
        }
        v.onError = { [weak self] msg in
            guard let self = self else { return }
            self.vlcVC = nil
            self.callJS("window.__native.error", [self.currentKey, msg])
        }
        vlcVC = v
        present(v, animated: true)
    }
    #endif

    private func reportPosition() {
        guard let p = player, let item = p.currentItem, !currentKey.isEmpty else { return }
        let pos = p.currentTime().seconds
        let dur = item.duration.seconds
        guard pos.isFinite, dur.isFinite, dur > 0 else { return }
        callJS("window.__native.pos", [currentKey, pos * 1000, dur * 1000])
    }

    private func removeItemObservers() {
        if let t = timeObserver { player?.removeTimeObserver(t) }
        timeObserver = nil
        statusObservation?.invalidate()
        statusObservation = nil
        if let e = endObserver { NotificationCenter.default.removeObserver(e) }
        endObserver = nil
    }

    private func failed(_ msg: String) {
        let key = currentKey
        closeTimer?.invalidate()
        closeTimer = nil
        if let vc = playerVC, vc.presentingViewController != nil { vc.dismiss(animated: true) }
        playerVC = nil
        removeItemObservers()
        player?.replaceCurrentItem(with: nil)
        callJS("window.__native.error", [key, msg])
    }

    /// Kijkt of de gebruiker de speler heeft gesloten.
    private func startCloseWatch() {
        closeTimer?.invalidate()
        closeTimer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
            self?.checkClosed()
        }
    }

    private func checkClosed() {
        guard let vc = playerVC else {
            closeTimer?.invalidate()
            closeTimer = nil
            return
        }
        if vc.presentingViewController == nil && !vc.isBeingPresented && !inPiP {
            closeTimer?.invalidate()
            closeTimer = nil
            playerClosed()
        }
    }

    private func playerClosed() {
        reportPosition()
        let key = currentKey
        // via AirPlay op de tv laten doorspelen; anders stoppen
        if !(player?.isExternalPlaybackActive ?? false) {
            player?.pause()
            removeItemObservers()
            player?.replaceCurrentItem(with: nil)
        }
        playerVC = nil
        callJS("window.__native.closed", [key])
    }

    // MARK: - beeld-in-beeld

    func playerViewControllerWillStartPictureInPicture(_ playerViewController: AVPlayerViewController) {
        inPiP = true
    }

    func playerViewControllerDidStopPictureInPicture(_ playerViewController: AVPlayerViewController) {
        inPiP = false
    }

    func playerViewController(_ playerViewController: AVPlayerViewController,
                              restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void) {
        if playerViewController.presentingViewController == nil {
            present(playerViewController, animated: true) { completionHandler(true) }
        } else {
            completionHandler(true)
        }
    }
}

#if canImport(GoogleCast)
// MARK: - Chromecast
extension WebViewController: GCKSessionManagerListener, GCKRemoteMediaClientListener {

    fileprivate func addCastButton(to vc: AVPlayerViewController) {
        let b = GCKUICastButton(frame: CGRect(x: 0, y: 0, width: 44, height: 44))
        b.tintColor = .white
        b.translatesAutoresizingMaskIntoConstraints = false
        vc.view.addSubview(b)
        NSLayoutConstraint.activate([
            b.trailingAnchor.constraint(equalTo: vc.view.safeAreaLayoutGuide.trailingAnchor, constant: -12),
            b.topAnchor.constraint(equalTo: vc.view.safeAreaLayoutGuide.topAnchor, constant: 52),
            b.widthAnchor.constraint(equalToConstant: 44),
            b.heightAnchor.constraint(equalToConstant: 44)
        ])
    }

    private static func contentType(_ url: URL) -> String {
        switch url.pathExtension.lowercased() {
        case "m3u8": return "application/x-mpegurl"
        case "mkv": return "video/x-matroska"
        case "ts": return "video/mp2t"
        case "webm": return "video/webm"
        default: return "video/mp4"
        }
    }

    fileprivate func castPlay(_ session: GCKCastSession, url: URL, key: String, title: String, subtitle: String, startMs: Double, live: Bool) {
        guard let client = session.remoteMediaClient else { return }
        currentKey = key
        castEnded = false
        let meta = GCKMediaMetadata(metadataType: .movie)
        meta.setString(title, forKey: kGCKMetadataKeyTitle)
        meta.setString(subtitle, forKey: kGCKMetadataKeySubtitle)
        let info = GCKMediaInformationBuilder(contentURL: url)
        info.streamType = live ? .live : .buffered
        info.contentType = WebViewController.contentType(url)
        info.metadata = meta
        let opts = GCKMediaLoadOptions()
        opts.autoplay = true
        if !live && startMs > 1000 { opts.playPosition = startMs / 1000 }
        client.remove(self)
        client.add(self)
        client.loadMedia(info.build(), with: opts)
        GCKCastContext.sharedInstance().presentDefaultExpandedMediaControls()
    }

    /// Verbinding met Chromecast gemaakt terwijl er iets speelt: daar verder kijken
    func sessionManager(_ sessionManager: GCKSessionManager, didStart session: GCKCastSession) {
        guard let b = lastPlay, let s = b["url"] as? String, let url = URL(string: s) else { return }
        var pos: Double = -1
        if let vc = playerVC {
            let t = player?.currentTime().seconds ?? 0
            pos = t.isFinite ? t * 1000 : 0
            closeTimer?.invalidate()
            closeTimer = nil
            player?.pause()
            removeItemObservers()
            player?.replaceCurrentItem(with: nil)
            playerVC = nil
            vc.dismiss(animated: false)
        }
        #if canImport(MobileVLCKit)
        if let v = vlcVC {
            pos = v.positionMs
            vlcVC = nil
            v.stopPlayback()
            v.dismiss(animated: false)
        }
        #endif
        guard pos >= 0 else { return }   // er speelde niets
        castPlay(session, url: url, key: b["key"] as? String ?? "", title: b["title"] as? String ?? "",
                 subtitle: b["subtitle"] as? String ?? "", startMs: pos,
                 live: (b["live"] as? NSNumber)?.boolValue ?? false)
    }

    func sessionManager(_ sessionManager: GCKSessionManager, didEnd session: GCKCastSession, withError error: Error?) {
        session.remoteMediaClient?.remove(self)
        callJS("window.__native.closed", [currentKey])
    }

    /// Positie bijhouden (verder kijken) en na afloop de volgende aflevering starten
    func remoteMediaClient(_ client: GCKRemoteMediaClient, didUpdate mediaStatus: GCKMediaStatus?) {
        guard let st = mediaStatus else { return }
        if st.playerState == .idle && st.idleReason == .finished && !castEnded {
            castEnded = true
            callJS("window.__native.ended", [currentKey])
            return
        }
        if st.playerState == .idle && st.idleReason == .error {
            callJS("window.__native.error", [currentKey, "De Chromecast kan deze video niet afspelen."])
            return
        }
        let dur = st.mediaInformation?.streamDuration ?? 0
        let pos = client.approximateStreamPosition()
        if !currentKey.isEmpty, dur.isFinite, dur > 0, pos > 0, Date().timeIntervalSince(lastCastReport) > 5 {
            lastCastReport = Date()
            callJS("window.__native.pos", [currentKey, pos * 1000, dur * 1000])
        }
    }
}
#endif

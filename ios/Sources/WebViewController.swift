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
        ucc.add(handler, name: "subs")
        ucc.add(handler, name: "cast")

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
        case "subs":
            #if canImport(MobileVLCKit)
            vlcVC?.showFoundSubs(body["items"] as? [[String: Any]] ?? [], note: body["note"] as? String ?? "")
            #endif
        case "cast":
            #if canImport(GoogleCast)
            castCommand(body["cmd"] as? String ?? "", body["value"])
            #endif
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
        let findSubs = (b["findSubs"] as? NSNumber)?.boolValue ?? false
        if live || findSubs || WebViewController.vlcExtensions.contains(url.pathExtension.lowercased()) {
            playWithVLC(url: url, key: key, title: title, subtitle: subtitle, startMs: startMs, live: live,
                        hasPrev: (b["hasPrev"] as? NSNumber)?.boolValue ?? false,
                        hasNext: (b["hasNext"] as? NSNumber)?.boolValue ?? false,
                        canFind: (b["canFind"] as? NSNumber)?.boolValue ?? false, findSubs: findSubs)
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
            #if canImport(MobileVLCKit)
            if (b["canFind"] as? NSNumber)?.boolValue ?? false { addSubsButton(to: vc) }
            #endif
            present(vc, animated: true) { p.play() }
            startCloseWatch()
        }
    }

    // MARK: - VLC (voor .mkv e.d.)
    #if canImport(MobileVLCKit)

    /// De iPhone-speler kan geen eigen ondertitels toevoegen: deze knop zet de video op dezelfde plek over naar de VLC-speler.
    private func addSubsButton(to vc: AVPlayerViewController) {
        let b = PressButton()
        b.setImage(UIImage(systemName: "captions.bubble"), for: .normal)
        b.tintColor = .white
        b.accessibilityLabel = "Online ondertitels zoeken"
        b.translatesAutoresizingMaskIntoConstraints = false
        b.addAction(UIAction { [weak self] _ in
            guard let self = self, var again = self.lastPlay else { return }
            let t = self.player?.currentTime().seconds ?? 0
            again["startMs"] = t.isFinite ? t * 1000 : 0
            again["findSubs"] = true
            self.play(again)
        }, for: .touchUpInside)
        vc.view.addSubview(b)
        NSLayoutConstraint.activate([
            b.trailingAnchor.constraint(equalTo: vc.view.safeAreaLayoutGuide.trailingAnchor, constant: -12),
            b.topAnchor.constraint(equalTo: vc.view.safeAreaLayoutGuide.topAnchor, constant: 98),
            b.widthAnchor.constraint(equalToConstant: 44),
            b.heightAnchor.constraint(equalToConstant: 44)
        ])
    }

    private func playWithVLC(url: URL, key: String, title: String, subtitle: String, startMs: Double, live: Bool, hasPrev: Bool, hasNext: Bool,
                             canFind: Bool, findSubs: Bool) {
        // stond de iPhone-speler nog open? die eerst stoppen en sluiten
        let old = playerVC
        if old != nil {
            closeTimer?.invalidate()
            closeTimer = nil
            player?.pause()
            removeItemObservers()
            player?.replaceCurrentItem(with: nil)
            playerVC = nil
        }
        currentKey = key

        if let v = vlcVC, v.presentingViewController != nil {
            v.isLive = live
            v.hasPrev = hasPrev
            v.hasNext = hasNext
            v.canFindSubs = canFind
            v.load(url: url, title: title, subtitle: subtitle, startMs: startMs)   // volgende aflevering in dezelfde speler
            return
        }
        let v = VLCPlayerViewController(url: url, title: title, subtitle: subtitle, startMs: startMs)
        v.isLive = live
        v.hasPrev = hasPrev
        v.hasNext = hasNext
        v.canFindSubs = canFind
        v.findSubsAtStart = findSubs
        v.onFindSubs = { [weak self] in self?.callJS("window.__native.findSubs", []) }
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
        if let old = old, old.presentingViewController != nil {
            old.dismiss(animated: false) { self.present(v, animated: true) }   // pas tonen als de vorige speler echt weg is
        } else {
            present(v, animated: true)
        }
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
        pushCast(open: true)
    }

    // MARK: eigen bedieningsscherm (mobile.js, #cast)

    /// Stuurt de toestand van de tv naar de webweergave.
    fileprivate func pushCast(open: Bool = false) {
        guard let s = GCKCastContext.sharedInstance().sessionManager.currentCastSession else {
            callJS("window.__native.cast", [NSNull()])
            return
        }
        func num(_ v: Double) -> Double { v.isFinite && v > 0 ? v : 0 }   // NaN/oneindig kan niet in JSON
        let st = s.remoteMediaClient?.mediaStatus
        let info = st?.mediaInformation
        let state: String
        switch st?.playerState {
        case .playing: state = "playing"
        case .paused: state = "paused"
        case .buffering: state = "buffering"
        case .loading: state = "loading"
        default: state = open ? "loading" : "idle"
        }
        let active = Set((st?.activeTrackIDs ?? []).map { $0.intValue })
        let tracks: [[String: Any]] = (info?.mediaTracks ?? []).compactMap { t in
            guard t.type == .text || t.type == .audio else { return nil }
            return ["id": t.identifier, "type": t.type == .text ? "text" : "audio", "name": t.name ?? "", "lang": t.languageCode ?? "",
                    "on": active.contains(t.identifier), "online": t.identifier == WebViewController.onlineTrack]
        }
        // vlak na het starten staat in de status nog de vorige video
        let fresh = open ? lastPlay : nil
        callJS("window.__native.cast", [[
            "device": s.device.friendlyName ?? "Tv", "key": currentKey, "state": state,
            "title": fresh?["title"] as? String ?? info?.metadata?.string(forKey: kGCKMetadataKeyTitle) ?? "",
            "sub": fresh?["subtitle"] as? String ?? info?.metadata?.string(forKey: kGCKMetadataKeySubtitle) ?? "",
            "live": (fresh?["live"] as? NSNumber)?.boolValue ?? (info?.streamType == .live),
            "pos": open ? 0 : num(s.remoteMediaClient?.approximateStreamPosition() ?? 0),
            "dur": open ? 0 : num(info?.streamDuration ?? 0),
            "volume": num(Double(s.currentDeviceVolume)), "muted": s.currentDeviceMuted,
            "tvVolume": s.device.hasCapabilities(.masterOrFixedVolume), "tracks": tracks
        ] as [String: Any], open])
    }

    private static let onlineTrack = 9001

    fileprivate func castCommand(_ cmd: String, _ value: Any?) {
        let ctx = GCKCastContext.sharedInstance()
        if cmd == "pick" { ctx.presentCastDialog(); return }
        guard let s = ctx.sessionManager.currentCastSession else { pushCast(); return }
        let client = s.remoteMediaClient
        let n = (value as? NSNumber)?.doubleValue ?? 0
        switch cmd {
        case "play": client?.play()
        case "pause": client?.pause()
        case "seek":
            let o = GCKMediaSeekOptions()
            o.interval = n
            client?.seek(with: o)
        case "volume": s.setDeviceVolume(Float(max(0, min(1, n))))
        case "mute": s.setDeviceMuted(n != 0)
        case "tracks": client?.setActiveTrackIDs(value as? [NSNumber] ?? [])
        case "sub": if let v = value as? [String: Any] { castOnlineSub(client, v) }
        case "stop": ctx.sessionManager.endSessionAndStopCasting(true)
        case "leave": ctx.sessionManager.endSession()
        default: pushCast()
        }
    }

    /// De ontvanger neemt alleen bij het laden een ondertitel aan: dezelfde video opnieuw laden op dezelfde plek.
    /// De tv haalt de tekst zelf op; op de telefoon wordt niets bewaard.
    private func castOnlineSub(_ client: GCKRemoteMediaClient?, _ item: [String: Any]) {
        guard let client = client, let now = client.mediaStatus?.mediaInformation, let vtt = item["vtt"] as? String,
              let track = GCKMediaTrack(identifier: WebViewController.onlineTrack, contentIdentifier: vtt, contentType: "text/vtt", type: .text,
                                        textSubtype: .subtitles, name: item["label"] as? String, languageCode: item["lang"] as? String, customData: nil)
        else { return }
        let info = GCKMediaInformationBuilder(mediaInformation: now)
        info.mediaTracks = [track]
        let look = GCKMediaTextTrackStyle.createDefault()
        look.fontScale = [0.8, 1, 1.25, 1.5][max(0, min(3, SubStyle.size))]
        look.foregroundColor = GCKColor(uiColor: SubStyle.textColor)
        look.backgroundColor = GCKColor(uiColor: UIColor(white: 0, alpha: SubStyle.style == 2 ? 0.75 : 0))
        look.edgeType = .outline
        look.edgeColor = GCKColor(uiColor: .black)
        info.textTrackStyle = look
        let opts = GCKMediaLoadOptions()
        opts.autoplay = true
        opts.playPosition = client.approximateStreamPosition()
        opts.activeTrackIDs = [NSNumber(value: WebViewController.onlineTrack)]
        client.loadMedia(info.build(), with: opts)
    }

    @objc(sessionManager:didResumeCastSession:)
    func sessionManager(_ sessionManager: GCKSessionManager, didResumeCastSession session: GCKCastSession) {
        session.remoteMediaClient?.remove(self)
        session.remoteMediaClient?.add(self)
        pushCast()
    }

    func sessionManager(_ sessionManager: GCKSessionManager, castSession session: GCKCastSession, didReceiveDeviceVolume volume: Float, muted: Bool) {
        pushCast()
    }

    /// Verbinding met Chromecast gemaakt terwijl er iets speelt: daar verder kijken
    func sessionManager(_ sessionManager: GCKSessionManager, didStart session: GCKCastSession) {
        guard let b = lastPlay, let s = b["url"] as? String, let url = URL(string: s) else { pushCast(); return }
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
        guard pos >= 0 else {   // er speelde niets: wel alvast volgen wat de tv doet
            session.remoteMediaClient?.remove(self)
            session.remoteMediaClient?.add(self)
            pushCast()
            return
        }
        castPlay(session, url: url, key: b["key"] as? String ?? "", title: b["title"] as? String ?? "",
                 subtitle: b["subtitle"] as? String ?? "", startMs: pos,
                 live: (b["live"] as? NSNumber)?.boolValue ?? false)
    }

    func sessionManager(_ sessionManager: GCKSessionManager, didEnd session: GCKCastSession, withError error: Error?) {
        session.remoteMediaClient?.remove(self)
        callJS("window.__native.cast", [NSNull()])
        callJS("window.__native.closed", [currentKey])
    }

    /// Positie bijhouden (verder kijken) en na afloop de volgende aflevering starten
    func remoteMediaClient(_ client: GCKRemoteMediaClient, didUpdate mediaStatus: GCKMediaStatus?) {
        pushCast()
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

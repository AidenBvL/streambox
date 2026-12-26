#if canImport(MobileVLCKit)
import UIKit
import MobileVLCKit
#if canImport(GoogleCast)
import GoogleCast
#endif

/// Speler voor formaten die de iPhone zelf niet kan (zoals .mkv), gebaseerd op VLC.
/// Liggend beeld, geanimeerde bediening, dubbeltikken links/rechts om te spoelen,
/// en een zijpaneel voor ondertitels (taal, grootte, stijl, vertraging), audio, snelheid, beeld en slaaptimer.
final class VLCPlayerViewController: UIViewController, VLCMediaPlayerDelegate, UIGestureRecognizerDelegate {

    // MARK: terugmeldingen naar de app
    var onPosition: ((Double, Double) -> Void)?
    var onEnded: (() -> Void)?
    var onClose: ((Double, Double) -> Void)?
    var onError: ((String) -> Void)?
    var onPrev: (() -> Void)?
    var onNext: (() -> Void)?
    var onSubStyle: ((Int, Int) -> Void)?
    var onFindSubs: (() -> Void)?
    var canFindSubs = false
    var findSubsAtStart = false

    var hasPrev = false { didSet { updateEpisodeButtons() } }
    var hasNext = false { didSet { updateEpisodeButtons() } }
    var isLive = false { didSet { updateEpisodeButtons() } }   // live: vorige/volgende = zender, geen "Volgende aflevering"

    // MARK: speler
    private var mediaPlayer: VLCMediaPlayer!
    private let videoView = UIView()
    private var currentURL: URL?

    // MARK: bediening
    private let overlay = UIView()
    private let topShade = CAGradientLayer()
    private let bottomShade = CAGradientLayer()
    private let topBar = UIStackView()
    private let titleLabel = UILabel()
    private let subtitleLabel = UILabel()
    private let closeButton = PressButton()
    private let centerRow = UIStackView()
    private let playButton = PressButton()
    private let backButton = PressButton()
    private let forwardButton = PressButton()
    private let prevButton = PressButton()
    private let nextButton = PressButton()
    private let bottomBar = UIStackView()
    private let slider = UISlider()
    private let elapsedLabel = UILabel()
    private let remainingLabel = UILabel()
    private let scrubBubble = UILabel()
    private var subsButton: PressButton!
    private var audioButton: PressButton!
    private var speedButton: PressButton!
    private var aspectButton: PressButton!
    private var sleepButton: PressButton!
    private let nextEpisodeButton = PressButton()
    private let spinner = UIActivityIndicatorView(style: .large)
    private let toast = UILabel()
    private let leftRipple = SeekRipple(forward: false)
    private let rightRipple = SeekRipple(forward: true)
    private let upNext = UpNextCard()
    private var activePanel: OptionPanel?

    // MARK: toestand
    private var titleText = ""
    private var subtitleText = ""
    private var startMs: Double = 0
    private var didStartSeek = false
    private var isScrubbing = false
    private var finished = false
    private var hideTimer: Timer?
    private var sleepTimer: Timer?
    private var sleepEnd: Date?
    private var lastReport = Date.distantPast
    private var lastProgress = Date()   // live: laatste moment dat de tijd verderliep
    private var fillMode = false
    private var subDelayMs = 0
    private var rate: Float = 1
    private var controlsVisible = true
    private var restore: (sub: Int32, audio: Int32)?
    // tijdelijke online ondertitels: bestand in een tijdelijke map, weg zodra de video stopt
    private var onlineSub: (label: String, file: URL)?
    private var ownTracks: Set<Int32>?          // sporen uit de video zelf; de rest is online toegevoegd
    private var replacedTracks: Set<Int32> = []
    private var restoreOnline = false
    private var foundSubs: [[String: Any]]?     // nil = nog aan het zoeken
    private var foundNote = ""
    private static let subsDir = FileManager.default.temporaryDirectory.appendingPathComponent("ondertitels", isDirectory: true)
    private var lastTap = Date.distantPast
    private var lastTapSide = 0
    private var seekStreak = false
    private var upNextDismissed = false

    init(url: URL, title: String, subtitle: String, startMs: Double) {
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
        modalTransitionStyle = .crossDissolve
        currentURL = url
        titleText = title
        subtitleText = subtitle
        self.startMs = startMs
    }

    required init?(coder: NSCoder) { fatalError("niet gebruikt") }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .landscape }
    override var preferredInterfaceOrientationForPresentation: UIInterfaceOrientation { .landscapeRight }
    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }

    // MARK: - opbouw

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        videoView.backgroundColor = .black
        videoView.frame = view.bounds
        videoView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        videoView.isUserInteractionEnabled = false
        view.addSubview(videoView)

        for r in [leftRipple, rightRipple] {
            r.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(r)
        }
        buildOverlay()

        upNext.translatesAutoresizingMaskIntoConstraints = false
        upNext.addTarget(self, action: #selector(nextTapped), for: .touchUpInside)
        upNext.onDismiss = { [weak self] in self?.upNextDismissed = true }
        view.addSubview(upNext)

        NSLayoutConstraint.activate([
            leftRipple.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            leftRipple.topAnchor.constraint(equalTo: view.topAnchor),
            leftRipple.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            leftRipple.widthAnchor.constraint(equalTo: view.widthAnchor, multiplier: 0.36),
            rightRipple.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            rightRipple.topAnchor.constraint(equalTo: view.topAnchor),
            rightRipple.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            rightRipple.widthAnchor.constraint(equalTo: view.widthAnchor, multiplier: 0.36),
            upNext.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -20),
            upNext.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -110)
        ])

        mediaPlayer = makePlayer()

        // één tik = bediening tonen/verbergen (direct); twee tikken links/rechts = 10 sec spoelen
        let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))
        tap.delegate = self
        view.addGestureRecognizer(tap)

        let pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinched(_:)))
        pinch.delegate = self
        view.addGestureRecognizer(pinch)

        if let url = currentURL { load(url: url, title: titleText, subtitle: subtitleText, startMs: startMs) }

        // live loopt soms vast (server verbreekt na ~10 min): staat de tijd 8 sec stil, dan opnieuw verbinden
        Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] t in
            guard let self = self else { t.invalidate(); return }
            guard self.isLive, self.view.window != nil, self.mediaPlayer.state != .paused, Date().timeIntervalSince(self.lastProgress) > 8 else { return }
            self.reconnect()
        }
    }

    private func reconnect() {
        guard let url = currentURL else { return }
        lastProgress = Date()
        showToast("Opnieuw verbinden…")
        startMedia(url)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let b = view.bounds
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        topShade.frame = CGRect(x: 0, y: 0, width: b.width, height: 140)
        bottomShade.frame = CGRect(x: 0, y: b.height - 190, width: b.width, height: 190)
        CATransaction.commit()
        applyFill(animated: false)
    }

    private func makePlayer() -> VLCMediaPlayer {
        let p = VLCMediaPlayer(options: SubStyle.vlcOptions())
        p.delegate = self
        p.drawable = videoView
        SubStyle.apply(to: p)
        return p
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if findSubsAtStart {
            findSubsAtStart = false
            openFindPanel()
        }
    }

    /// Nieuwe video in dezelfde speler (bijv. volgende aflevering).
    func load(url: URL, title: String, subtitle: String, startMs: Double) {
        dropOnlineSubs()
        currentURL = url
        titleText = title
        subtitleText = subtitle
        self.startMs = startMs
        didStartSeek = false
        finished = false
        upNextDismissed = false
        upNext.hide()
        setTitles(title, subtitle)
        slider.value = 0
        elapsedLabel.text = "0:00"
        remainingLabel.text = ""
        startMedia(url)
        showControls()
    }

    private func startMedia(_ url: URL) {
        lastProgress = Date()
        let media = VLCMedia(url: url)
        media.addOption(":network-caching=2000")
        mediaPlayer.media = media
        setSpinner(true)
        mediaPlayer.play()
        if subDelayMs != 0 { mediaPlayer.currentVideoSubTitleDelay = subDelayMs * 1000 }
    }

    private func setTitles(_ title: String, _ subtitle: String) {
        UIView.transition(with: topBar, duration: 0.3, options: .transitionCrossDissolve) {
            self.titleLabel.text = title
            self.subtitleLabel.text = subtitle
            self.subtitleLabel.isHidden = subtitle.isEmpty
        }
    }

    /// Huidige positie (voor overzetten naar Chromecast)
    var positionMs: Double { currentMs() }

    /// Stoppen zonder terugmelding (als er naar de iPhone-speler gewisseld wordt).
    func stopPlayback() {
        hideTimer?.invalidate()
        sleepTimer?.invalidate()
        onPosition = nil; onEnded = nil; onClose = nil; onError = nil; onPrev = nil; onNext = nil
        mediaPlayer.stop()
        dropOnlineSubs()
    }

    // MARK: - knoppen maken

    private func iconButton(_ b: PressButton, _ name: String, _ size: CGFloat, _ action: Selector) {
        let cfg = UIImage.SymbolConfiguration(pointSize: size, weight: .semibold)
        b.setImage(UIImage(systemName: name, withConfiguration: cfg), for: .normal)
        b.tintColor = .white
        b.translatesAutoresizingMaskIntoConstraints = false
        b.addTarget(self, action: action, for: .touchUpInside)
        b.addTarget(self, action: #selector(controlTouched), for: .touchDown)
        b.layer.shadowColor = UIColor.black.cgColor
        b.layer.shadowOpacity = 0.35
        b.layer.shadowRadius = 6
        b.layer.shadowOffset = .zero
        b.widthAnchor.constraint(greaterThanOrEqualToConstant: 54).isActive = true
        b.heightAnchor.constraint(greaterThanOrEqualToConstant: 54).isActive = true
    }

    private func pillConfig(_ title: String, _ image: String) -> UIButton.Configuration {
        var c = UIButton.Configuration.filled()
        c.image = UIImage(systemName: image, withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold))
        c.imagePadding = 6
        c.cornerStyle = .capsule
        c.baseBackgroundColor = UIColor(white: 1, alpha: 0.14)
        c.baseForegroundColor = .white
        c.contentInsets = NSDirectionalEdgeInsets(top: 8, leading: 14, bottom: 8, trailing: 14)
        var t = AttributeContainer()
        t.font = UIFont.systemFont(ofSize: 13, weight: .semibold)
        c.attributedTitle = AttributedString(title, attributes: t)
        return c
    }

    private func pill(_ title: String, _ image: String, _ action: @escaping () -> Void) -> PressButton {
        let b = PressButton(configuration: pillConfig(title, image))
        b.pressScale = 0.92
        b.addAction(UIAction { _ in action() }, for: .touchUpInside)
        b.addTarget(self, action: #selector(controlTouched), for: .touchDown)
        return b
    }

    private func setPillTitle(_ b: UIButton?, _ title: String, active: Bool? = nil) {
        guard let b = b, var c = b.configuration else { return }
        var t = AttributeContainer()
        t.font = UIFont.systemFont(ofSize: 13, weight: .semibold)
        c.attributedTitle = AttributedString(title, attributes: t)
        if let active = active {
            c.baseBackgroundColor = active ? OptionPanel.accent.withAlphaComponent(0.85) : UIColor(white: 1, alpha: 0.14)
        }
        UIView.transition(with: b, duration: 0.25, options: .transitionCrossDissolve) { b.configuration = c }
        bounce(b)
    }

    private func buildOverlay() {
        overlay.frame = view.bounds
        overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(overlay)

        topShade.colors = [UIColor(white: 0, alpha: 0.8).cgColor, UIColor.clear.cgColor]
        bottomShade.colors = [UIColor.clear.cgColor, UIColor(white: 0, alpha: 0.88).cgColor]
        overlay.layer.addSublayer(topShade)
        overlay.layer.addSublayer(bottomShade)

        // --- boven: sluiten + titel
        iconButton(closeButton, "chevron.down", 22, #selector(closeTapped))
        titleLabel.font = .systemFont(ofSize: 18, weight: .bold)
        titleLabel.textColor = .white
        subtitleLabel.font = .systemFont(ofSize: 13, weight: .medium)
        subtitleLabel.textColor = UIColor(white: 1, alpha: 0.72)
        let titles = UIStackView(arrangedSubviews: [titleLabel, subtitleLabel])
        titles.axis = .vertical
        titles.spacing = 2
        titles.setContentHuggingPriority(.defaultLow, for: .horizontal)
        topBar.addArrangedSubview(closeButton)
        topBar.addArrangedSubview(titles)
        #if canImport(GoogleCast)
        let cast = GCKUICastButton(frame: CGRect(x: 0, y: 0, width: 44, height: 44))
        cast.tintColor = .white
        cast.widthAnchor.constraint(equalToConstant: 44).isActive = true
        cast.heightAnchor.constraint(equalToConstant: 44).isActive = true
        topBar.addArrangedSubview(cast)
        #endif
        topBar.spacing = 6
        topBar.alignment = .center
        topBar.translatesAutoresizingMaskIntoConstraints = false
        overlay.addSubview(topBar)

        // --- midden
        iconButton(prevButton, "backward.end.fill", 22, #selector(prevTapped))
        iconButton(backButton, "gobackward.10", 30, #selector(backTapped))
        iconButton(playButton, "pause.fill", 34, #selector(playTapped))
        iconButton(forwardButton, "goforward.10", 30, #selector(forwardTapped))
        iconButton(nextButton, "forward.end.fill", 22, #selector(nextTapped))
        playButton.pressScale = 0.85
        // ronde, halfdoorzichtige achtergrond achter het pauze-icoon (geen extra laag erboven)
        playButton.backgroundColor = UIColor(white: 1, alpha: 0.2)
        playButton.layer.cornerRadius = 40
        playButton.layer.borderWidth = 1
        playButton.layer.borderColor = UIColor(white: 1, alpha: 0.25).cgColor
        playButton.widthAnchor.constraint(equalToConstant: 80).isActive = true
        playButton.heightAnchor.constraint(equalToConstant: 80).isActive = true
        for v in [prevButton, backButton, playButton, forwardButton, nextButton] { centerRow.addArrangedSubview(v) }
        centerRow.axis = .horizontal
        centerRow.alignment = .center
        centerRow.spacing = 36
        centerRow.translatesAutoresizingMaskIntoConstraints = false
        overlay.addSubview(centerRow)

        // --- onder: tijd + tijdbalk
        for l in [elapsedLabel, remainingLabel] {
            l.font = .monospacedDigitSystemFont(ofSize: 13, weight: .medium)
            l.textColor = .white
            l.setContentHuggingPriority(.required, for: .horizontal)
            l.setContentCompressionResistancePriority(.required, for: .horizontal)
        }
        remainingLabel.textAlignment = .right
        slider.minimumTrackTintColor = OptionPanel.accent
        slider.maximumTrackTintColor = UIColor(white: 1, alpha: 0.3)
        slider.setThumbImage(thumbImage(14), for: .normal)
        slider.setThumbImage(thumbImage(24), for: .highlighted)
        slider.addTarget(self, action: #selector(scrubStart), for: .touchDown)
        slider.addTarget(self, action: #selector(scrubMove), for: .valueChanged)
        slider.addTarget(self, action: #selector(scrubEnd), for: [.touchUpInside, .touchUpOutside, .touchCancel])
        let timeRow = UIStackView(arrangedSubviews: [elapsedLabel, slider, remainingLabel])
        timeRow.axis = .horizontal
        timeRow.alignment = .center
        timeRow.spacing = 12

        scrubBubble.font = .monospacedDigitSystemFont(ofSize: 15, weight: .bold)
        scrubBubble.textColor = .black
        scrubBubble.backgroundColor = .white
        scrubBubble.textAlignment = .center
        scrubBubble.layer.cornerRadius = 10
        scrubBubble.clipsToBounds = true
        scrubBubble.alpha = 0
        scrubBubble.frame = CGRect(x: 0, y: 0, width: 84, height: 30)
        overlay.addSubview(scrubBubble)

        // --- onder: knoppenrij
        subsButton = pill("Ondertitels", "captions.bubble") { [weak self] in self?.openSubtitlePanel() }
        audioButton = pill("Audio", "speaker.wave.2.fill") { [weak self] in self?.openAudioPanel() }
        speedButton = pill("1x", "speedometer") { [weak self] in self?.openSpeedPanel() }
        aspectButton = pill("Passend", "aspectratio") { [weak self] in self?.openAspectPanel() }
        sleepButton = pill("Slaaptimer", "moon.zzz.fill") { [weak self] in self?.openSleepPanel() }

        var nc = pillConfig("Volgende aflevering", "forward.end.fill")
        nc.baseBackgroundColor = .white
        nc.baseForegroundColor = .black
        nc.imagePlacement = .trailing
        nextEpisodeButton.configuration = nc
        nextEpisodeButton.pressScale = 0.92
        nextEpisodeButton.addTarget(self, action: #selector(nextTapped), for: .touchUpInside)

        let spacer = UIView()
        spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)
        let buttonRow = UIStackView(arrangedSubviews: [subsButton, audioButton, speedButton, aspectButton, sleepButton, spacer, nextEpisodeButton])
        buttonRow.axis = .horizontal
        buttonRow.alignment = .center
        buttonRow.spacing = 8

        bottomBar.addArrangedSubview(timeRow)
        bottomBar.addArrangedSubview(buttonRow)
        bottomBar.axis = .vertical
        bottomBar.spacing = 12
        bottomBar.translatesAutoresizingMaskIntoConstraints = false
        overlay.addSubview(bottomBar)

        // --- laden + meldingen
        spinner.color = .white
        spinner.translatesAutoresizingMaskIntoConstraints = false
        spinner.isUserInteractionEnabled = false
        view.addSubview(spinner)

        toast.font = .systemFont(ofSize: 15, weight: .semibold)
        toast.textColor = .white
        toast.backgroundColor = UIColor(white: 0.08, alpha: 0.85)
        toast.textAlignment = .center
        toast.layer.cornerRadius = 17
        toast.clipsToBounds = true
        toast.alpha = 0
        toast.isUserInteractionEnabled = false
        toast.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(toast)

        let g = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            topBar.topAnchor.constraint(equalTo: g.topAnchor, constant: 4),
            topBar.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 4),
            topBar.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -16),

            centerRow.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            centerRow.centerYAnchor.constraint(equalTo: view.centerYAnchor),

            bottomBar.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 16),
            bottomBar.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -16),
            bottomBar.bottomAnchor.constraint(equalTo: g.bottomAnchor, constant: -10),

            spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor),

            toast.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            toast.topAnchor.constraint(equalTo: g.topAnchor, constant: 64),
            toast.heightAnchor.constraint(equalToConstant: 34),
            toast.widthAnchor.constraint(greaterThanOrEqualToConstant: 150)
        ])
        updateEpisodeButtons()
        updateSubsPill()
    }

    private func thumbImage(_ d: CGFloat) -> UIImage {
        let pad: CGFloat = 4
        let r = UIGraphicsImageRenderer(size: CGSize(width: d + pad * 2, height: d + pad * 2))
        return r.image { ctx in
            ctx.cgContext.setShadow(offset: .zero, blur: 4, color: UIColor(white: 0, alpha: 0.5).cgColor)
            UIColor.white.setFill()
            ctx.cgContext.fillEllipse(in: CGRect(x: pad, y: pad, width: d, height: d))
        }
    }

    private func updateEpisodeButtons() {
        prevButton.isHidden = !hasPrev
        nextButton.isHidden = !hasNext
        nextEpisodeButton.isHidden = !hasNext || isLive
    }

    private var subsOn: Bool?
    private func updateSubsPill() {
        let on = mediaPlayer != nil && mediaPlayer.currentVideoSubTitleIndex >= 0
        guard on != subsOn else { return }
        subsOn = on
        setPillTitle(subsButton, "Ondertitels", active: on)
    }

    // MARK: - kleine animaties

    private func bounce(_ v: UIView, scale: CGFloat = 1.12) {
        v.layer.removeAnimation(forKey: "bounce")
        let a = CAKeyframeAnimation(keyPath: "transform.scale")
        a.values = [1, scale, 0.96, 1]
        a.keyTimes = [0, 0.35, 0.7, 1]
        a.duration = 0.35
        v.layer.add(a, forKey: "bounce")
    }

    private func spin(_ v: UIButton, clockwise: Bool) {
        let a = CAKeyframeAnimation(keyPath: "transform.rotation.z")
        let d: CGFloat = clockwise ? 0.6 : -0.6
        a.values = [0, d, 0]
        a.keyTimes = [0, 0.4, 1]
        a.duration = 0.4
        a.timingFunctions = [CAMediaTimingFunction(name: .easeOut), CAMediaTimingFunction(name: .easeInEaseOut)]
        v.imageView?.layer.add(a, forKey: "spin")
    }

    private func setSpinner(_ on: Bool) {
        if on {
            guard !spinner.isAnimating else { return }
            spinner.alpha = 0
            spinner.startAnimating()
            UIView.animate(withDuration: 0.25) { self.spinner.alpha = 1 }
        } else if spinner.isAnimating {
            UIView.animate(withDuration: 0.2, animations: { self.spinner.alpha = 0 }) { _ in self.spinner.stopAnimating() }
        }
    }

    private func showToast(_ text: String) {
        toast.layer.removeAllAnimations()
        toast.text = "   \(text)   "
        toast.transform = CGAffineTransform(translationX: 0, y: -12).scaledBy(x: 0.9, y: 0.9)
        UIView.animate(withDuration: 0.4, delay: 0, usingSpringWithDamping: 0.7, initialSpringVelocity: 0.5, options: [.beginFromCurrentState]) {
            self.toast.alpha = 1
            self.toast.transform = .identity
        }
        UIView.animate(withDuration: 0.3, delay: 1.4, options: [.allowUserInteraction], animations: {
            self.toast.alpha = 0
            self.toast.transform = CGAffineTransform(translationX: 0, y: -8)
        })
    }

    // MARK: - tonen / verbergen

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        if let p = activePanel, let v = touch.view, v.isDescendant(of: p) { return false }
        var v: UIView? = touch.view
        while let cur = v {
            if cur is UIControl { return false }
            v = cur.superview
        }
        return true
    }

    func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

    @objc private func handleTap(_ g: UITapGestureRecognizer) {
        let x = g.location(in: view).x, w = view.bounds.width
        let side = x < w * 0.36 ? -1 : (x > w * 0.64 ? 1 : 0)
        let now = Date()
        let gap = now.timeIntervalSince(lastTap)
        defer { lastTap = now; lastTapSide = side }

        if side != 0 && side == lastTapSide && (gap < 0.3 || (seekStreak && gap < 0.7)) {
            if !seekStreak { toggleOverlay() }   // eerste tik terugdraaien
            seekStreak = true
            seek(by: side * 10, ripple: true)
            return
        }
        seekStreak = false
        toggleOverlay()
    }

    private func toggleOverlay() {
        if controlsVisible { hideControls() } else { showControls() }
    }

    @objc private func controlTouched() { scheduleHide() }

    private func showControls() {
        let wasHidden = !controlsVisible || overlay.isHidden
        controlsVisible = true
        overlay.isHidden = false
        if wasHidden {
            topBar.transform = CGAffineTransform(translationX: 0, y: -18)
            bottomBar.transform = CGAffineTransform(translationX: 0, y: 22)
            centerRow.transform = CGAffineTransform(scaleX: 0.9, y: 0.9)
        }
        UIView.animate(withDuration: 0.4, delay: 0, usingSpringWithDamping: 0.85, initialSpringVelocity: 0,
                       options: [.allowUserInteraction, .beginFromCurrentState]) {
            self.overlay.alpha = 1
            self.topBar.transform = .identity
            self.bottomBar.transform = .identity
            self.centerRow.transform = .identity
        }
        upNext.raise(controlsVisible: true)
        scheduleHide()
    }

    private func hideControls() {
        controlsVisible = false
        hideTimer?.invalidate()
        UIView.animate(withDuration: 0.3, delay: 0, options: [.curveEaseIn, .allowUserInteraction, .beginFromCurrentState], animations: {
            self.overlay.alpha = 0
            self.topBar.transform = CGAffineTransform(translationX: 0, y: -14)
            self.bottomBar.transform = CGAffineTransform(translationX: 0, y: 18)
            self.centerRow.transform = CGAffineTransform(scaleX: 0.94, y: 0.94)
        }) { _ in
            if !self.controlsVisible { self.overlay.isHidden = true }
        }
        upNext.raise(controlsVisible: false)
    }

    /// Verbergt de bediening na 4 seconden, maar niet bij pauze, spoelen of een open paneel.
    private func scheduleHide() {
        hideTimer?.invalidate()
        hideTimer = Timer.scheduledTimer(withTimeInterval: 4, repeats: false) { [weak self] _ in
            guard let self = self, self.mediaPlayer.isPlaying, !self.isScrubbing, self.activePanel == nil else { return }
            self.hideControls()
        }
    }

    // MARK: - knoppen

    @objc private func playTapped() {
        if mediaPlayer.isPlaying { mediaPlayer.pause(); setPlayIcon(false) } else { mediaPlayer.play(); setPlayIcon(true) }
        bounce(playButton, scale: 1.15)
        scheduleHide()
    }

    private func setPlayIcon(_ playing: Bool) {
        let cfg = UIImage.SymbolConfiguration(pointSize: 34, weight: .semibold)
        let img = UIImage(systemName: playing ? "pause.fill" : "play.fill", withConfiguration: cfg)
        guard playButton.image(for: .normal) != img else { return }
        UIView.transition(with: playButton, duration: 0.22, options: [.transitionCrossDissolve, .allowUserInteraction]) {
            self.playButton.setImage(img, for: .normal)
        }
    }

    @objc private func backTapped() { spin(backButton, clockwise: false); seek(by: -10, ripple: false) }
    @objc private func forwardTapped() { spin(forwardButton, clockwise: true); seek(by: 10, ripple: false) }

    private func seek(by seconds: Int, ripple: Bool) {
        if seconds < 0 { mediaPlayer.jumpBackward(Int32(-seconds)) } else { mediaPlayer.jumpForward(Int32(seconds)) }
        if ripple {
            (seconds < 0 ? leftRipple : rightRipple).pulse(add: abs(seconds))
        } else {
            showToast(seconds < 0 ? "−\(-seconds) sec" : "+\(seconds) sec")
        }
        scheduleHide()
    }

    @objc private func prevTapped() { reportNow(); onPrev?() }
    @objc private func nextTapped() { reportNow(); upNext.hide(); onNext?() }

    @objc private func scrubStart() {
        isScrubbing = true
        hideTimer?.invalidate()
        moveBubble()
        UIView.animate(withDuration: 0.2) { self.scrubBubble.alpha = 1; self.scrubBubble.transform = .identity }
    }

    @objc private func scrubMove() {
        let dur = durationMs()
        if dur > 0 {
            let t = Double(slider.value) * dur
            elapsedLabel.text = fmt(t)
            remainingLabel.text = "−" + fmt(dur - t)
            scrubBubble.text = fmt(t)
        }
        moveBubble()
    }

    private func moveBubble() {
        let track = slider.trackRect(forBounds: slider.bounds)
        let thumb = slider.thumbRect(forBounds: slider.bounds, trackRect: track, value: slider.value)
        let c = slider.convert(CGPoint(x: thumb.midX, y: thumb.minY), to: overlay)
        let w = max(70, (scrubBubble.text as NSString? ?? "").size(withAttributes: [.font: scrubBubble.font!]).width + 22)
        scrubBubble.bounds.size = CGSize(width: w, height: 30)
        scrubBubble.center = CGPoint(x: c.x, y: c.y - 22)
    }

    @objc private func scrubEnd() {
        mediaPlayer.position = slider.value
        isScrubbing = false
        UIView.animate(withDuration: 0.2) { self.scrubBubble.alpha = 0 }
        scheduleHide()
    }

    @objc private func pinched(_ g: UIPinchGestureRecognizer) {
        guard g.state == .ended else { return }
        let want = g.scale > 1
        if want != fillMode {
            setFill(want)
            showToast(fillMode ? "Beeld vullen" : "Passend")
        }
    }

    @objc private func closeTapped() {
        let pos = currentMs(), dur = durationMs()
        hideTimer?.invalidate()
        sleepTimer?.invalidate()
        activePanel?.close(animated: false)
        mediaPlayer.stop()
        dropOnlineSubs()
        dismiss(animated: true) { [weak self] in self?.onClose?(pos, dur) }
    }

    private func reportNow() {
        let pos = currentMs(), dur = durationMs()
        if dur > 0 { onPosition?(pos, dur) }
    }

    // MARK: - zijpanelen

    private func openPanel(_ title: String, _ builder: @escaping (OptionPanel) -> Void) {
        activePanel?.close(animated: false)
        hideTimer?.invalidate()
        let p = OptionPanel(title: title, builder: builder)
        p.onHide = { [weak self, weak p] in
            guard let self = self else { return }
            if self.activePanel === p { self.activePanel = nil }
            self.scheduleHide()
        }
        activePanel = p
        p.present(in: view)
    }

    private func openSubtitlePanel() {
        openPanel("Ondertitels") { [weak self] p in
            guard let self = self else { return }
            let names = self.mediaPlayer.videoSubTitlesNames as? [String] ?? []
            let idx = self.mediaPlayer.videoSubTitlesIndexes as? [NSNumber] ?? []
            p.section("Taal")
            var any = false
            for (i, name) in names.enumerated() where i < idx.count {
                let id = idx[i].int32Value
                if self.replacedTracks.contains(id) { continue }
                any = true
                let label = id < 0 ? "Uit" : self.isOnline(id) ? (self.onlineSub?.label ?? "Online") : self.prettyTrack(name)
                p.option(label, icon: id < 0 ? "captions.bubble" : "text.bubble",
                         selected: id == self.mediaPlayer.currentVideoSubTitleIndex) { [weak self, weak p] in
                    self?.mediaPlayer.currentVideoSubTitleIndex = id
                    self?.updateSubsPill()
                    self?.showToast(id < 0 ? "Ondertitels uit" : label)
                    p?.reload()
                }
            }
            if !any { p.note("Deze video heeft geen ingebouwde ondertitels.") }
            if self.canFindSubs {
                p.option("Online zoeken…", detail: "Tijdelijk, wordt na het kijken verwijderd", icon: "magnifyingglass", selected: false) { [weak self] in
                    self?.openFindPanel()
                }
            }

            p.section("Voorbeeld")
            p.custom(self.subtitlePreview())

            p.section("Grootte")
            p.chips(["S", "M", "L", "XL"], selected: SubStyle.size) { [weak self, weak p] i in
                guard SubStyle.size != i else { return }
                SubStyle.size = i
                p?.reload()
                self?.restyleSubtitles("Grootte: \(SubStyle.sizeNames[i])")
            }
            p.section("Stijl")
            p.chips(SubStyle.styleNames, selected: SubStyle.style) { [weak self, weak p] i in
                guard SubStyle.style != i else { return }
                SubStyle.style = i
                p?.reload()
                self?.restyleSubtitles("Stijl: \(SubStyle.styleNames[i])")
            }

            p.section("Vertraging")
            p.stepper(self.fmtDelay(self.subDelayMs), minus: { [weak self, weak p] in
                self?.changeDelay(-250); p?.reload()
            }, plus: { [weak self, weak p] in
                self?.changeDelay(250); p?.reload()
            })
            p.chips(["−2s", "−0,5s", "0", "+0,5s", "+2s"], selected: -1) { [weak self, weak p] i in
                guard let self = self else { return }
                let steps = [-2000, -500, 0, 500, 2000]
                self.changeDelay(i == 2 ? -self.subDelayMs : steps[i])
                p?.reload()
            }
            p.note("Komen de ondertitels te vroeg? Kies +. Te laat? Kies −.")
        }
    }

    // MARK: - tijdelijke online ondertitels

    private func isOnline(_ id: Int32) -> Bool { id >= 0 && ownTracks.map { !$0.contains(id) } ?? false }

    /// Zoeken doet de webkant (subs.js); het antwoord komt binnen via showFoundSubs.
    private func openFindPanel() {
        foundSubs = nil
        foundNote = ""
        openPanel("Online ondertitels") { [weak self] p in
            guard let self = self else { return }
            guard let items = self.foundSubs else { p.note("Zoeken…"); return }
            if !self.foundNote.isEmpty { p.note(self.foundNote) }
            for it in items {
                guard let label = it["label"] as? String, let s = it["url"] as? String, let url = URL(string: s) else { continue }
                p.option(label, detail: it["detail"] as? String, icon: "text.bubble", selected: false) { [weak self] in
                    self?.downloadSub(url, label: label)
                }
            }
        }
        onFindSubs?()
    }

    func showFoundSubs(_ items: [[String: Any]], note: String) {
        foundSubs = items
        foundNote = note
        activePanel?.reload()
    }

    private func downloadSub(_ url: URL, label: String) {
        let forVideo = currentURL
        activePanel?.close()
        showToast("Ondertitel downloaden…")
        URLSession.shared.dataTask(with: url) { [weak self] data, response, _ in
            let ok = (response as? HTTPURLResponse)?.statusCode == 200
            DispatchQueue.main.async {
                guard let self = self, self.currentURL == forVideo, self.view.window != nil else { return }   // al een andere video of gesloten
                let file = VLCPlayerViewController.subsDir.appendingPathComponent(UUID().uuidString + ".srt")
                do {
                    guard ok, let data = data, !data.isEmpty else { throw URLError(.badServerResponse) }
                    try FileManager.default.createDirectory(at: VLCPlayerViewController.subsDir, withIntermediateDirectories: true)
                    try data.write(to: file)
                } catch {
                    self.showToast("Downloaden mislukt")
                    return
                }
                if let old = self.onlineSub { try? FileManager.default.removeItem(at: old.file) }
                self.onlineSub = (label + " (online)", file)
                self.addOnlineSub(show: true)
                self.showToast(label)
            }
        }.resume()
    }

    private func trackIndexes() -> [Int32] { (mediaPlayer.videoSubTitlesIndexes as? [NSNumber] ?? []).map { $0.int32Value } }

    private func addOnlineSub(show: Bool) {
        guard let sub = onlineSub else { return }
        if ownTracks == nil { ownTracks = Set(trackIndexes()) }
        replacedTracks = Set(trackIndexes().filter { isOnline($0) })   // eerder gekozen online versie: VLC houdt het spoor, wij tonen het niet meer
        _ = mediaPlayer.addPlaybackSlave(sub.file, type: .subtitle, enforce: show)
    }

    private func dropOnlineSubs() {
        onlineSub = nil
        ownTracks = nil
        replacedTracks = []
        restoreOnline = false
        try? FileManager.default.removeItem(at: VLCPlayerViewController.subsDir)
    }

    private func subtitlePreview() -> UIView {
        let box = UIView()
        box.backgroundColor = UIColor(white: 0, alpha: 0.45)
        box.layer.cornerRadius = 12
        box.clipsToBounds = true
        let grad = CAGradientLayer()
        grad.colors = [UIColor(red: 0.16, green: 0.24, blue: 0.36, alpha: 1).cgColor, UIColor(red: 0.07, green: 0.09, blue: 0.14, alpha: 1).cgColor]
        grad.frame = CGRect(x: 0, y: 0, width: 600, height: 90)
        box.layer.addSublayer(grad)
        let l = UILabel()
        l.text = " Zo zien je ondertitels eruit "
        l.font = .systemFont(ofSize: SubStyle.previewFontSize, weight: .bold)
        l.textColor = SubStyle.textColor
        l.adjustsFontSizeToFitWidth = true
        l.minimumScaleFactor = 0.6
        if SubStyle.style == 2 {
            l.backgroundColor = UIColor(white: 0, alpha: 0.75)
        } else {
            l.shadowColor = .black
            l.shadowOffset = CGSize(width: 1, height: 1)
        }
        l.translatesAutoresizingMaskIntoConstraints = false
        box.addSubview(l)
        NSLayoutConstraint.activate([
            box.heightAnchor.constraint(equalToConstant: 76),
            l.centerXAnchor.constraint(equalTo: box.centerXAnchor),
            l.bottomAnchor.constraint(equalTo: box.bottomAnchor, constant: -12),
            l.leadingAnchor.constraint(greaterThanOrEqualTo: box.leadingAnchor, constant: 8),
            l.trailingAnchor.constraint(lessThanOrEqualTo: box.trailingAnchor, constant: -8)
        ])
        return box
    }

    /// Nieuwe grootte/stijl toepassen: de speler start kort opnieuw op dezelfde plek.
    private func restyleSubtitles(_ message: String) {
        onSubStyle?(SubStyle.size, SubStyle.style)
        guard let url = currentURL, mediaPlayer.media != nil else { return }
        let pos = currentMs()
        restore = (mediaPlayer.currentVideoSubTitleIndex, mediaPlayer.currentAudioTrackIndex)
        restoreOnline = isOnline(mediaPlayer.currentVideoSubTitleIndex)
        ownTracks = nil
        let wasPaused = !mediaPlayer.isPlaying
        let old = mediaPlayer!
        old.delegate = nil
        old.stop()
        old.drawable = nil
        mediaPlayer = makePlayer()
        startMs = pos
        didStartSeek = false
        startMedia(url)
        if wasPaused { setPlayIcon(true) }
        showToast(message)
    }

    private func changeDelay(_ step: Int) {
        subDelayMs += step
        mediaPlayer.currentVideoSubTitleDelay = subDelayMs * 1000   // microseconden
        showToast("Vertraging \(fmtDelay(subDelayMs))")
    }

    private func fmtDelay(_ ms: Int) -> String {
        if ms == 0 { return "0,0 sec" }
        return (ms > 0 ? "+" : "−") + String(format: "%.2f", Double(abs(ms)) / 1000).replacingOccurrences(of: ".", with: ",") + " sec"
    }

    private func prettyTrack(_ name: String) -> String {
        // "Track 1 - [Dutch]" → "Dutch"
        if let a = name.range(of: "["), let b = name.range(of: "]", range: a.upperBound..<name.endIndex) {
            let inner = String(name[a.upperBound..<b.lowerBound])
            if !inner.isEmpty { return inner.prefix(1).uppercased() + inner.dropFirst() }
        }
        return name
    }

    private func openAudioPanel() {
        openPanel("Audio") { [weak self] p in
            guard let self = self else { return }
            let names = self.mediaPlayer.audioTrackNames as? [String] ?? []
            let idx = self.mediaPlayer.audioTrackIndexes as? [NSNumber] ?? []
            p.section("Audiospoor")
            var any = false
            for (i, name) in names.enumerated() where i < idx.count {
                let id = idx[i].int32Value
                if id < 0 { continue }
                any = true
                let label = self.prettyTrack(name)
                p.option(label, icon: "waveform", selected: id == self.mediaPlayer.currentAudioTrackIndex) { [weak self, weak p] in
                    self?.mediaPlayer.currentAudioTrackIndex = id
                    self?.showToast(label)
                    p?.reload()
                }
            }
            if !any { p.note("Deze video heeft maar één audiospoor.") }
        }
    }

    private func openSpeedPanel() {
        openPanel("Afspeelsnelheid") { [weak self] p in
            guard let self = self else { return }
            p.section("Snelheid")
            for r: Float in [0.5, 0.75, 1.0, 1.25, 1.5, 2.0] {
                let label = r == 1 ? "Normaal (1x)" : String(format: "%gx", r).replacingOccurrences(of: ".", with: ",")
                p.option(label, icon: r < 1 ? "tortoise.fill" : (r > 1 ? "hare.fill" : "play.fill"),
                         selected: abs(self.rate - r) < 0.01) { [weak self, weak p] in
                    guard let self = self else { return }
                    self.rate = r
                    self.mediaPlayer.rate = r
                    self.setPillTitle(self.speedButton, String(format: "%gx", r).replacingOccurrences(of: ".", with: ","), active: r != 1)
                    self.showToast("Snelheid \(label)")
                    p?.reload()
                }
            }
        }
    }

    private func openAspectPanel() {
        openPanel("Beeld") { [weak self] p in
            guard let self = self else { return }
            p.section("Beeldverhouding")
            p.option("Passend", detail: "Hele beeld zichtbaar, eventueel zwarte randen", icon: "rectangle.arrowtriangle.2.inward",
                     selected: !self.fillMode) { [weak self, weak p] in self?.setFill(false); p?.reload() }
            p.option("Vullen", detail: "Schermvullend, randen vallen weg", icon: "rectangle.arrowtriangle.2.outward",
                     selected: self.fillMode) { [weak self, weak p] in self?.setFill(true); p?.reload() }
            p.note("Tip: knijp met twee vingers op het beeld om te wisselen.")
        }
    }

    private func setFill(_ on: Bool) {
        fillMode = on
        applyFill(animated: true)
        setPillTitle(aspectButton, on ? "Vullen" : "Passend", active: on)
    }

    private func applyFill(animated: Bool) {
        var t = CGAffineTransform.identity
        let vs = mediaPlayer?.videoSize ?? .zero
        if fillMode, vs.width > 0, vs.height > 0 {
            let b = view.bounds.size
            let fit = min(b.width / vs.width, b.height / vs.height)
            let fill = max(b.width / vs.width, b.height / vs.height)
            t = CGAffineTransform(scaleX: fill / fit, y: fill / fit)
        }
        guard videoView.transform != t else { return }
        if animated {
            UIView.animate(withDuration: 0.45, delay: 0, usingSpringWithDamping: 0.9, initialSpringVelocity: 0) { self.videoView.transform = t }
        } else {
            videoView.transform = t
        }
    }

    private func openSleepPanel() {
        openPanel("Slaaptimer") { [weak self] p in
            guard let self = self else { return }
            if let end = self.sleepEnd {
                let left = max(1, Int(ceil(end.timeIntervalSinceNow / 60)))
                p.section("Actief")
                p.option("Uitzetten", detail: "Stopt nu over \(left) min (om \(self.clock(end)))", icon: "moon.slash.fill",
                         selected: false, destructive: true) { [weak self, weak p] in self?.setSleep(0); p?.reload() }
            }
            p.section("Stoppen na")
            for m in [15, 30, 45, 60, 90, 120] {
                let end = Date().addingTimeInterval(TimeInterval(m * 60))
                p.option(m < 60 ? "\(m) minuten" : (m == 60 ? "1 uur" : String(format: "%g uur", Double(m) / 60).replacingOccurrences(of: ".", with: ",")),
                         detail: "tot \(self.clock(end))", icon: "moon.zzz", selected: false) { [weak self, weak p] in
                    self?.setSleep(m); p?.reload()
                }
            }
            if self.hasNext || self.durationMs() > 0 {
                p.option("Einde van deze aflevering", icon: "flag.checkered", selected: false) { [weak self, weak p] in
                    guard let self = self else { return }
                    let left = Int(ceil((self.durationMs() - self.currentMs()) / 60000))
                    self.setSleep(max(1, left)); p?.reload()
                }
            }
        }
    }

    private func clock(_ d: Date) -> String {
        let f = DateFormatter()
        f.dateFormat = "HH:mm"
        return f.string(from: d)
    }

    private func setSleep(_ minutes: Int) {
        sleepTimer?.invalidate()
        sleepTimer = nil
        sleepEnd = nil
        if minutes > 0 {
            sleepEnd = Date().addingTimeInterval(TimeInterval(minutes * 60))
            sleepTimer = Timer.scheduledTimer(withTimeInterval: TimeInterval(minutes * 60), repeats: false) { [weak self] _ in
                self?.closeTapped()
            }
            setPillTitle(sleepButton, "\(minutes) min", active: true)
            showToast("Slaaptimer: \(minutes) min")
        } else {
            setPillTitle(sleepButton, "Slaaptimer", active: false)
            showToast("Slaaptimer uit")
        }
    }

    // MARK: - tijd

    private func currentMs() -> Double { Double(mediaPlayer.time.intValue) }
    private func durationMs() -> Double { Double(mediaPlayer.media?.length.intValue ?? 0) }

    private func fmt(_ ms: Double) -> String {
        let s = Int(max(0, ms) / 1000)
        let h = s / 3600, m = (s % 3600) / 60, sec = s % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, sec) : String(format: "%d:%02d", m, sec)
    }

    // MARK: - VLC-gebeurtenissen

    func mediaPlayerStateChanged(_ aNotification: Notification) {
        switch mediaPlayer.state {
        case .playing:
            setSpinner(false)
            setPlayIcon(true)
            if !didStartSeek {
                didStartSeek = true
                if startMs > 1000 { mediaPlayer.time = VLCTime(int: Int32(startMs)) }
                if rate != 1 { mediaPlayer.rate = rate }
            }
            applyFill(animated: false)
        case .paused:
            setPlayIcon(false)
            showControls()
            hideTimer?.invalidate()
        case .buffering, .opening:
            if !mediaPlayer.isPlaying { setSpinner(true) }
        case .ended where isLive:
            reconnect()   // live hoort niet te eindigen: verbinding was verbroken
        case .ended:
            if !finished {
                finished = true
                upNext.hide()
                onEnded?()
            }
        case .error:
            setSpinner(false)
            dropOnlineSubs()
            let cb = onError
            dismiss(animated: true) { cb?("Deze video kon niet worden afgespeeld.") }
        default:
            break
        }
    }

    func mediaPlayerTimeChanged(_ aNotification: Notification) {
        lastProgress = Date()
        setSpinner(false)
        let pos = currentMs(), dur = durationMs()

        // na opnieuw starten (andere ondertitelstijl): sporen terugzetten
        if let r = restore, pos > 0 {
            restore = nil
            if !restoreOnline { mediaPlayer.currentVideoSubTitleIndex = r.sub }
            addOnlineSub(show: restoreOnline)
            if r.audio >= 0 { mediaPlayer.currentAudioTrackIndex = r.audio }
            if subDelayMs != 0 { mediaPlayer.currentVideoSubTitleDelay = subDelayMs * 1000 }
            updateSubsPill()
        }

        if !isScrubbing {
            slider.value = mediaPlayer.position
            elapsedLabel.text = fmt(pos)
            remainingLabel.text = dur > 0 ? "−" + fmt(dur - pos) : ""
        }
        if Date().timeIntervalSince(lastReport) > 5 {
            lastReport = Date()
            onPosition?(pos, dur)
            updateSubsPill()
        }

        // "Volgende aflevering" in de laatste 25 seconden
        if hasNext, dur > 60000, !upNextDismissed, !upNext.isShown {
            let left = dur - pos
            if left > 0 && left < 25000 { upNext.show(seconds: left / 1000, controlsVisible: controlsVisible) }
        }
    }
}

/// Halve cirkel met pijltjes die oplicht bij dubbeltikken om te spoelen.
private final class SeekRipple: UIView {
    private let forward: Bool
    private let circle = UIView()
    private let arrows = UIStackView()
    private let label = UILabel()
    private var total = 0
    private var resetWork: DispatchWorkItem?

    init(forward: Bool) {
        self.forward = forward
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        clipsToBounds = true
        alpha = 0
        circle.backgroundColor = UIColor(white: 1, alpha: 0.12)
        addSubview(circle)
        for _ in 0..<3 {
            let iv = UIImageView(image: UIImage(systemName: forward ? "play.fill" : "play.fill",
                                                withConfiguration: UIImage.SymbolConfiguration(pointSize: 14, weight: .bold)))
            iv.tintColor = .white
            if !forward { iv.transform = CGAffineTransform(scaleX: -1, y: 1) }
            iv.alpha = 0.3
            arrows.addArrangedSubview(iv)
        }
        arrows.spacing = 0
        label.font = .systemFont(ofSize: 15, weight: .bold)
        label.textColor = .white
        label.textAlignment = .center
        let v = UIStackView(arrangedSubviews: [arrows, label])
        v.axis = .vertical
        v.alignment = .center
        v.spacing = 6
        v.translatesAutoresizingMaskIntoConstraints = false
        addSubview(v)
        NSLayoutConstraint.activate([
            v.centerYAnchor.constraint(equalTo: centerYAnchor),
            v.centerXAnchor.constraint(equalTo: centerXAnchor, constant: forward ? 14 : -14)
        ])
    }
    required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        let d = bounds.height * 1.5
        circle.bounds = CGRect(x: 0, y: 0, width: d, height: d)
        circle.layer.cornerRadius = d / 2
        circle.center = CGPoint(x: forward ? bounds.width + d * 0.32 : -d * 0.32, y: bounds.midY)
    }

    func pulse(add seconds: Int) {
        resetWork?.cancel()
        total += seconds
        label.text = "\(total) seconden"
        superview?.bringSubviewToFront(self)
        UIView.animate(withDuration: 0.15) { self.alpha = 1 }
        circle.transform = CGAffineTransform(scaleX: 0.92, y: 0.92)
        UIView.animate(withDuration: 0.35, delay: 0, usingSpringWithDamping: 0.6, initialSpringVelocity: 0.8, options: [.beginFromCurrentState]) {
            self.circle.transform = .identity
        }
        // pijltjes lopen na elkaar op
        let items: [UIView] = forward ? arrows.arrangedSubviews : Array(arrows.arrangedSubviews.reversed())
        for (i, a) in items.enumerated() {
            UIView.animateKeyframes(withDuration: 0.6, delay: Double(i) * 0.1, options: [], animations: {
                UIView.addKeyframe(withRelativeStartTime: 0, relativeDuration: 0.4) { a.alpha = 1 }
                UIView.addKeyframe(withRelativeStartTime: 0.4, relativeDuration: 0.6) { a.alpha = 0.3 }
            })
        }
        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            UIView.animate(withDuration: 0.3, animations: { self.alpha = 0 }) { _ in self.total = 0 }
        }
        resetWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8, execute: work)
    }
}

/// Kaartje rechtsonder met aftellen naar de volgende aflevering.
private final class UpNextCard: UIControl {
    private let fill = UIView()
    private let label = UILabel()
    private let closeBtn = UIButton(type: .system)
    private(set) var isShown = false
    var onDismiss: (() -> Void)?
    private var bottomOffset: CGFloat = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(white: 1, alpha: 0.2)
        layer.cornerRadius = 12
        layer.cornerCurve = .continuous
        clipsToBounds = true
        alpha = 0
        isHidden = true

        fill.backgroundColor = .white
        fill.isUserInteractionEnabled = false
        addSubview(fill)

        label.text = "Volgende aflevering"
        label.font = .systemFont(ofSize: 15, weight: .bold)
        label.textColor = .black
        let icon = UIImageView(image: UIImage(systemName: "play.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .bold)))
        icon.tintColor = .black
        let row = UIStackView(arrangedSubviews: [icon, label])
        row.spacing = 8
        row.alignment = .center
        row.isUserInteractionEnabled = false
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)

        closeBtn.setImage(UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .bold)), for: .normal)
        closeBtn.tintColor = .black
        closeBtn.translatesAutoresizingMaskIntoConstraints = false
        closeBtn.addTarget(self, action: #selector(dismissTapped), for: .touchUpInside)
        addSubview(closeBtn)

        NSLayoutConstraint.activate([
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            row.centerYAnchor.constraint(equalTo: centerYAnchor),
            closeBtn.leadingAnchor.constraint(equalTo: row.trailingAnchor, constant: 8),
            closeBtn.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -6),
            closeBtn.centerYAnchor.constraint(equalTo: centerYAnchor),
            closeBtn.widthAnchor.constraint(equalToConstant: 32),
            heightAnchor.constraint(equalToConstant: 46)
        ])
    }
    required init?(coder: NSCoder) { fatalError() }

    override var isHighlighted: Bool {
        didSet { UIView.animate(withDuration: 0.15) { self.transform = self.isHighlighted ? CGAffineTransform(scaleX: 0.95, y: 0.95) : .identity } }
    }

    @objc private func dismissTapped() { hide(); onDismiss?() }

    func show(seconds: Double, controlsVisible: Bool) {
        isShown = true
        isHidden = false
        layoutIfNeeded()
        fill.layer.removeAllAnimations()
        fill.frame = CGRect(x: 0, y: 0, width: 0, height: bounds.height)
        transform = CGAffineTransform(translationX: 60, y: controlsVisible ? 0 : 70)
        UIView.animate(withDuration: 0.5, delay: 0, usingSpringWithDamping: 0.8, initialSpringVelocity: 0.4) {
            self.alpha = 1
            self.transform = CGAffineTransform(translationX: 0, y: controlsVisible ? 0 : 70)
        }
        UIView.animate(withDuration: max(1, seconds), delay: 0, options: [.curveLinear, .allowUserInteraction]) {
            self.fill.frame = CGRect(x: 0, y: 0, width: self.bounds.width, height: self.bounds.height)
        }
    }

    /// Schuift omlaag als de bediening verdwijnt (zodat de kaart niet in de lucht hangt).
    func raise(controlsVisible: Bool) {
        guard isShown else { return }
        UIView.animate(withDuration: 0.35, delay: 0, usingSpringWithDamping: 0.85, initialSpringVelocity: 0, options: [.allowUserInteraction, .beginFromCurrentState]) {
            self.transform = CGAffineTransform(translationX: 0, y: controlsVisible ? 0 : 70)
        }
    }

    func hide() {
        guard isShown else { return }
        isShown = false
        UIView.animate(withDuration: 0.25, animations: {
            self.alpha = 0
            self.transform = self.transform.translatedBy(x: 60, y: 0)
        }) { _ in if !self.isShown { self.isHidden = true } }
    }
}
#endif

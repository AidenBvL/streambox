import UIKit
import AVFoundation

/// Ondertitel-weergave (grootte en stijl), bewaard op de iPhone en gebruikt door beide spelers.
enum SubStyle {
    static let sizeNames = ["Klein", "Normaal", "Groot", "Extra groot"]
    static let styleNames = ["Wit", "Geel", "Zwart vlak"]

    /// VLC: relatieve grootte (lager getal = grotere letters)
    private static let vlcRel = [22, 17, 13, 10]
    /// iPhone-speler: grootte in procenten
    private static let percent = [80, 100, 135, 170]

    static var size: Int {
        get { clamp(UserDefaults.standard.object(forKey: "subSize") as? Int ?? 1, sizeNames.count) }
        set { UserDefaults.standard.set(clamp(newValue, sizeNames.count), forKey: "subSize") }
    }
    static var style: Int {
        get { clamp(UserDefaults.standard.object(forKey: "subStyle") as? Int ?? 0, styleNames.count) }
        set { UserDefaults.standard.set(clamp(newValue, styleNames.count), forKey: "subStyle") }
    }

    private static func clamp(_ v: Int, _ n: Int) -> Int { max(0, min(n - 1, v)) }

    static var textColor: UIColor { style == 1 ? UIColor(red: 1, green: 0.9, blue: 0.2, alpha: 1) : .white }
    static var previewFontSize: CGFloat { 15 * CGFloat(percent[size]) / 100 }

    /// Opties voor de VLC-bibliotheek (gelden voor de hele speler).
    static func vlcOptions() -> [String] {
        var o = ["--freetype-rel-fontsize=\(vlcRel[size])", "--freetype-bold"]
        o.append("--freetype-color=\(style == 1 ? 0xFFE633 : 0xFFFFFF)")
        if style == 2 {
            o += ["--freetype-background-opacity=190", "--freetype-background-color=0", "--freetype-outline-thickness=0"]
        } else {
            o += ["--freetype-background-opacity=0", "--freetype-outline-thickness=4"]
        }
        return o
    }

    /// Ook via de speler zelf instellen (werkt bij nieuwere VLCKit-versies).
    static func apply(to player: NSObject) {
        let calls: [(String, NSNumber)] = [
            ("setTextRendererFontSize:", NSNumber(value: vlcRel[size])),
            ("setTextRendererFontColor:", NSNumber(value: style == 1 ? 0xFFE633 : 0xFFFFFF)),
            ("setTextRendererFontForceBold:", NSNumber(value: true))
        ]
        for (name, value) in calls {
            let sel = NSSelectorFromString(name)
            if player.responds(to: sel) { _ = player.perform(sel, with: value) }
        }
    }

    /// Regels voor de iPhone-speler (AVPlayer).
    static func avRules() -> [AVTextStyleRule] {
        var attrs: [String: Any] = [
            kCMTextMarkupAttribute_RelativeFontSize as String: percent[size]
        ]
        if style == 1 {
            attrs[kCMTextMarkupAttribute_ForegroundColorARGB as String] = [1, 1, 0.9, 0.2]
        } else {
            attrs[kCMTextMarkupAttribute_ForegroundColorARGB as String] = [1, 1, 1, 1]
        }
        if style == 2 {
            attrs[kCMTextMarkupAttribute_BackgroundColorARGB as String] = [0.75, 0, 0, 0]
        }
        if let rule = AVTextStyleRule(textMarkupAttributes: attrs) { return [rule] }
        return []
    }
}

/// Knop die zacht inveert bij aanraken en een tikje geeft.
class PressButton: UIButton {
    var pressScale: CGFloat = 0.9
    var haptics = true
    private let feedback = UIImpactFeedbackGenerator(style: .light)

    override init(frame: CGRect) {
        super.init(frame: frame)
        addTarget(self, action: #selector(tapped), for: .touchUpInside)
        addTarget(self, action: #selector(down), for: .touchDown)
    }
    required init?(coder: NSCoder) { fatalError() }

    @objc private func down() { if haptics { feedback.prepare() } }
    @objc private func tapped() { if haptics { feedback.impactOccurred(intensity: 0.7) } }

    override var isHighlighted: Bool {
        didSet {
            guard oldValue != isHighlighted else { return }
            let pressed = isHighlighted
            UIView.animate(withDuration: pressed ? 0.12 : 0.45, delay: 0,
                           usingSpringWithDamping: pressed ? 1 : 0.45, initialSpringVelocity: 0,
                           options: [.allowUserInteraction, .beginFromCurrentState]) {
                self.transform = pressed ? CGAffineTransform(scaleX: self.pressScale, y: self.pressScale) : .identity
                self.alpha = pressed ? 0.85 : 1
            }
        }
    }
}

/// Zijpaneel dat van rechts in beeld schuift (wazige achtergrond, veegbaar om te sluiten).
final class OptionPanel: UIView, UIGestureRecognizerDelegate {
    static let accent = UIColor(red: 0.24, green: 0.61, blue: 1, alpha: 1)

    private let dim = UIControl()
    let card = UIVisualEffectView(effect: UIBlurEffect(style: .systemUltraThinMaterialDark))
    private let tint = UIView()
    private let header = UILabel()
    private let closeButton = PressButton()
    private let scroll = UIScrollView()
    private let stack = UIStackView()
    private let builder: (OptionPanel) -> Void
    var onHide: (() -> Void)?
    private(set) var isClosing = false

    init(title: String, builder: @escaping (OptionPanel) -> Void) {
        self.builder = builder
        super.init(frame: .zero)

        dim.backgroundColor = UIColor(white: 0, alpha: 0.35)
        dim.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)
        dim.translatesAutoresizingMaskIntoConstraints = false
        addSubview(dim)

        card.layer.cornerRadius = 24
        card.layer.cornerCurve = .continuous
        card.clipsToBounds = true
        card.translatesAutoresizingMaskIntoConstraints = false
        addSubview(card)
        tint.backgroundColor = UIColor(red: 0.05, green: 0.07, blue: 0.11, alpha: 0.55)
        tint.translatesAutoresizingMaskIntoConstraints = false
        card.contentView.addSubview(tint)

        header.text = title
        header.font = .systemFont(ofSize: 20, weight: .bold)
        header.textColor = .white
        header.translatesAutoresizingMaskIntoConstraints = false
        card.contentView.addSubview(header)

        closeButton.setImage(UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .bold)), for: .normal)
        closeButton.tintColor = .white
        closeButton.backgroundColor = UIColor(white: 1, alpha: 0.15)
        closeButton.layer.cornerRadius = 15
        closeButton.translatesAutoresizingMaskIntoConstraints = false
        closeButton.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)
        card.contentView.addSubview(closeButton)

        scroll.showsVerticalScrollIndicator = false
        scroll.alwaysBounceVertical = true
        scroll.translatesAutoresizingMaskIntoConstraints = false
        card.contentView.addSubview(scroll)
        stack.axis = .vertical
        stack.spacing = 6
        stack.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(stack)

        NSLayoutConstraint.activate([
            dim.leadingAnchor.constraint(equalTo: leadingAnchor), dim.trailingAnchor.constraint(equalTo: trailingAnchor),
            dim.topAnchor.constraint(equalTo: topAnchor), dim.bottomAnchor.constraint(equalTo: bottomAnchor),

            card.topAnchor.constraint(equalTo: safeAreaLayoutGuide.topAnchor, constant: 10),
            card.bottomAnchor.constraint(equalTo: safeAreaLayoutGuide.bottomAnchor, constant: -10),
            card.trailingAnchor.constraint(equalTo: safeAreaLayoutGuide.trailingAnchor, constant: -10),
            card.widthAnchor.constraint(equalTo: widthAnchor, multiplier: 0.44),
            card.widthAnchor.constraint(lessThanOrEqualToConstant: 400),
            card.widthAnchor.constraint(greaterThanOrEqualToConstant: 280).withPriority(.defaultHigh),

            tint.leadingAnchor.constraint(equalTo: card.contentView.leadingAnchor), tint.trailingAnchor.constraint(equalTo: card.contentView.trailingAnchor),
            tint.topAnchor.constraint(equalTo: card.contentView.topAnchor), tint.bottomAnchor.constraint(equalTo: card.contentView.bottomAnchor),

            header.topAnchor.constraint(equalTo: card.contentView.topAnchor, constant: 18),
            header.leadingAnchor.constraint(equalTo: card.contentView.leadingAnchor, constant: 20),
            closeButton.centerYAnchor.constraint(equalTo: header.centerYAnchor),
            closeButton.trailingAnchor.constraint(equalTo: card.contentView.trailingAnchor, constant: -16),
            closeButton.widthAnchor.constraint(equalToConstant: 30), closeButton.heightAnchor.constraint(equalToConstant: 30),

            scroll.topAnchor.constraint(equalTo: header.bottomAnchor, constant: 10),
            scroll.leadingAnchor.constraint(equalTo: card.contentView.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: card.contentView.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: card.contentView.bottomAnchor),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 4),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -18),
            stack.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 12),
            stack.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -12)
        ])

        let pan = UIPanGestureRecognizer(target: self, action: #selector(panned(_:)))
        pan.delegate = self
        card.addGestureRecognizer(pan)
        builder(self)
    }
    required init?(coder: NSCoder) { fatalError() }

    // MARK: tonen / sluiten

    func present(in host: UIView) {
        frame = host.bounds
        autoresizingMask = [.flexibleWidth, .flexibleHeight]
        host.addSubview(self)
        layoutIfNeeded()
        dim.alpha = 0
        card.transform = CGAffineTransform(translationX: card.bounds.width + 40, y: 0)
        // rijen één voor één laten binnenkomen
        for (i, v) in stack.arrangedSubviews.enumerated() {
            v.alpha = 0
            v.transform = CGAffineTransform(translationX: 30, y: 0)
            UIView.animate(withDuration: 0.45, delay: 0.08 + Double(min(i, 12)) * 0.025, usingSpringWithDamping: 0.85,
                           initialSpringVelocity: 0, options: [.allowUserInteraction]) {
                v.alpha = 1
                v.transform = .identity
            }
        }
        UIView.animate(withDuration: 0.5, delay: 0, usingSpringWithDamping: 0.86, initialSpringVelocity: 0.3,
                       options: [.allowUserInteraction]) {
            self.dim.alpha = 1
            self.card.transform = .identity
        }
    }

    @objc func closeTapped() { close() }

    func close(animated: Bool = true) {
        guard !isClosing else { return }
        isClosing = true
        let done = { self.removeFromSuperview(); self.onHide?() }
        guard animated else { done(); return }
        UIView.animate(withDuration: 0.28, delay: 0, options: [.curveEaseIn], animations: {
            self.dim.alpha = 0
            self.card.transform = CGAffineTransform(translationX: self.card.bounds.width + 40, y: 0)
        }) { _ in done() }
    }

    /// Inhoud opnieuw opbouwen (na een keuze), met een zachte overgang.
    func reload() {
        let offset = scroll.contentOffset
        stack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        builder(self)
        stack.layoutIfNeeded()
        scroll.contentOffset = offset
        UIView.transition(with: stack, duration: 0.2, options: [.transitionCrossDissolve, .allowUserInteraction], animations: nil)
    }

    // MARK: vegen om te sluiten

    override func gestureRecognizerShouldBegin(_ g: UIGestureRecognizer) -> Bool {
        guard let pan = g as? UIPanGestureRecognizer, g.view === card else { return super.gestureRecognizerShouldBegin(g) }
        let v = pan.velocity(in: self)
        return v.x > 0 && abs(v.x) > abs(v.y)
    }

    @objc private func panned(_ g: UIPanGestureRecognizer) {
        let x = max(0, g.translation(in: self).x)
        switch g.state {
        case .changed:
            card.transform = CGAffineTransform(translationX: x, y: 0)
            dim.alpha = 1 - min(1, x / card.bounds.width)
        case .ended, .cancelled:
            if x > 90 || g.velocity(in: self).x > 700 { close() } else {
                UIView.animate(withDuration: 0.4, delay: 0, usingSpringWithDamping: 0.8, initialSpringVelocity: 0) {
                    self.card.transform = .identity
                    self.dim.alpha = 1
                }
            }
        default: break
        }
    }

    // MARK: bouwstenen

    func section(_ text: String) {
        let l = UILabel()
        l.text = text.uppercased()
        l.font = .systemFont(ofSize: 11, weight: .bold)
        l.textColor = UIColor(white: 1, alpha: 0.5)
        let wrap = UIView()
        l.translatesAutoresizingMaskIntoConstraints = false
        wrap.addSubview(l)
        NSLayoutConstraint.activate([
            l.leadingAnchor.constraint(equalTo: wrap.leadingAnchor, constant: 8),
            l.topAnchor.constraint(equalTo: wrap.topAnchor, constant: stack.arrangedSubviews.isEmpty ? 2 : 14),
            l.bottomAnchor.constraint(equalTo: wrap.bottomAnchor, constant: -2)
        ])
        stack.addArrangedSubview(wrap)
    }

    func note(_ text: String) {
        let l = UILabel()
        l.text = text
        l.numberOfLines = 0
        l.font = .systemFont(ofSize: 12)
        l.textColor = UIColor(white: 1, alpha: 0.5)
        let wrap = UIView()
        l.translatesAutoresizingMaskIntoConstraints = false
        wrap.addSubview(l)
        NSLayoutConstraint.activate([
            l.leadingAnchor.constraint(equalTo: wrap.leadingAnchor, constant: 8),
            l.trailingAnchor.constraint(equalTo: wrap.trailingAnchor, constant: -8),
            l.topAnchor.constraint(equalTo: wrap.topAnchor, constant: 2),
            l.bottomAnchor.constraint(equalTo: wrap.bottomAnchor, constant: -2)
        ])
        stack.addArrangedSubview(wrap)
    }

    func custom(_ v: UIView) { stack.addArrangedSubview(v) }

    /// Keuzeregel met vinkje.
    func option(_ title: String, detail: String? = nil, icon: String? = nil, selected: Bool,
                destructive: Bool = false, action: @escaping () -> Void) {
        let b = PressButton()
        b.pressScale = 0.97
        b.layer.cornerRadius = 12
        b.layer.cornerCurve = .continuous
        b.backgroundColor = selected ? UIColor(white: 1, alpha: 0.14) : UIColor(white: 1, alpha: 0.04)

        let t = UILabel()
        t.text = title
        t.font = .systemFont(ofSize: 15, weight: selected ? .semibold : .regular)
        t.textColor = destructive ? UIColor(red: 1, green: 0.42, blue: 0.42, alpha: 1) : .white
        let col = UIStackView(arrangedSubviews: [t])
        col.axis = .vertical
        col.spacing = 1
        if let d = detail, !d.isEmpty {
            let s = UILabel()
            s.text = d
            s.font = .systemFont(ofSize: 12)
            s.textColor = UIColor(white: 1, alpha: 0.55)
            col.addArrangedSubview(s)
        }
        var row: [UIView] = []
        if let icon = icon {
            let iv = UIImageView(image: UIImage(systemName: icon, withConfiguration: UIImage.SymbolConfiguration(pointSize: 14, weight: .semibold)))
            iv.tintColor = UIColor(white: 1, alpha: 0.8)
            iv.contentMode = .center
            iv.widthAnchor.constraint(equalToConstant: 22).isActive = true
            row.append(iv)
        }
        row.append(col)
        let check = UIImageView(image: UIImage(systemName: "checkmark.circle.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold)))
        check.tintColor = OptionPanel.accent
        check.alpha = selected ? 1 : 0
        check.setContentHuggingPriority(.required, for: .horizontal)
        row.append(check)
        let h = UIStackView(arrangedSubviews: row)
        h.spacing = 10
        h.alignment = .center
        h.isUserInteractionEnabled = false
        h.translatesAutoresizingMaskIntoConstraints = false
        b.addSubview(h)
        NSLayoutConstraint.activate([
            h.leadingAnchor.constraint(equalTo: b.leadingAnchor, constant: 14),
            h.trailingAnchor.constraint(equalTo: b.trailingAnchor, constant: -12),
            h.topAnchor.constraint(equalTo: b.topAnchor, constant: 11),
            h.bottomAnchor.constraint(equalTo: b.bottomAnchor, constant: -11),
            b.heightAnchor.constraint(greaterThanOrEqualToConstant: 46)
        ])
        b.addAction(UIAction { _ in action() }, for: .touchUpInside)
        stack.addArrangedSubview(b)
    }

    /// Rij met gelijke keuzeknoppen (bijv. grootte).
    func chips(_ titles: [String], selected: Int, action: @escaping (Int) -> Void) {
        let h = UIStackView()
        h.axis = .horizontal
        h.spacing = 6
        h.distribution = .fillEqually
        for (i, title) in titles.enumerated() {
            var c = UIButton.Configuration.filled()
            var a = AttributeContainer()
            a.font = UIFont.systemFont(ofSize: 13, weight: .semibold)
            c.attributedTitle = AttributedString(title, attributes: a)
            c.cornerStyle = .medium
            c.baseBackgroundColor = i == selected ? OptionPanel.accent : UIColor(white: 1, alpha: 0.1)
            c.baseForegroundColor = .white
            c.contentInsets = NSDirectionalEdgeInsets(top: 10, leading: 4, bottom: 10, trailing: 4)
            c.titleLineBreakMode = .byTruncatingTail
            let b = PressButton(configuration: c)
            b.addAction(UIAction { _ in action(i) }, for: .touchUpInside)
            h.addArrangedSubview(b)
        }
        stack.addArrangedSubview(h)
    }

    /// − waarde + (bijv. vertraging).
    func stepper(_ value: String, minus: @escaping () -> Void, plus: @escaping () -> Void) {
        func circleButton(_ name: String, _ act: @escaping () -> Void) -> PressButton {
            let b = PressButton()
            b.setImage(UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .bold)), for: .normal)
            b.tintColor = .white
            b.backgroundColor = UIColor(white: 1, alpha: 0.12)
            b.layer.cornerRadius = 21
            b.widthAnchor.constraint(equalToConstant: 42).isActive = true
            b.heightAnchor.constraint(equalToConstant: 42).isActive = true
            b.addAction(UIAction { _ in act() }, for: .touchUpInside)
            return b
        }
        let l = UILabel()
        l.text = value
        l.textAlignment = .center
        l.font = .monospacedDigitSystemFont(ofSize: 17, weight: .semibold)
        l.textColor = .white
        let h = UIStackView(arrangedSubviews: [circleButton("minus", minus), l, circleButton("plus", plus)])
        h.alignment = .center
        h.spacing = 10
        h.isLayoutMarginsRelativeArrangement = true
        h.layoutMargins = UIEdgeInsets(top: 2, left: 6, bottom: 2, right: 6)
        stack.addArrangedSubview(h)
    }
}

extension NSLayoutConstraint {
    func withPriority(_ p: UILayoutPriority) -> NSLayoutConstraint { priority = p; return self }
}

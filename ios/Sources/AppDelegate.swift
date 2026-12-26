import UIKit
import AVFoundation
#if canImport(GoogleCast)
import GoogleCast
#endif

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // geluid ook bij stilzetknop, en doorspelen via AirPlay op de achtergrond
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback, options: [])
        try? AVAudioSession.sharedInstance().setActive(true)

        let w = UIWindow(frame: UIScreen.main.bounds)
        #if canImport(GoogleCast)
        // Chromecast: standaard-ontvanger van Google; de bediening is een eigen scherm in de webweergave (#cast)
        let opts = GCKCastOptions(discoveryCriteria: GCKDiscoveryCriteria(applicationID: kGCKDefaultMediaReceiverApplicationID))
        opts.physicalVolumeButtonsWillControlDeviceVolume = true
        GCKCastContext.setSharedInstanceWith(opts)
        GCKCastContext.sharedInstance().useDefaultExpandedMediaControls = false
        let container = GCKCastContext.sharedInstance().createCastContainerController(for: WebViewController())
        container.miniMediaControlsItemEnabled = false
        container.view.backgroundColor = UIColor(red: 0.04, green: 0.06, blue: 0.09, alpha: 1)   // strook onder de thuisbalk niet wit
        w.rootViewController = container
        #else
        w.rootViewController = WebViewController()
        #endif
        w.backgroundColor = UIColor(red: 0.04, green: 0.06, blue: 0.09, alpha: 1)
        w.makeKeyAndVisible()
        window = w
        return true
    }
}

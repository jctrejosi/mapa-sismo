import UIKit
import Capacitor
import CoreBluetooth

/// ViewController propio para registrar el plugin local de baliza BLE.
class MyViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(SosBeaconPlugin())
    }
}

/// Baliza BLE de auxilio (rol periférico).
///
/// Expone una característica READ con el mensaje JSON y una característica
/// WRITE para que el dispositivo cercano confirme (ACK). El plugin oficial
/// @capacitor-community/bluetooth-le solo hace rol central (escaneo).
@objc(SosBeaconPlugin)
public class SosBeaconPlugin: CAPPlugin, CAPBridgedPlugin, CBPeripheralManagerDelegate {
    public let identifier = "SosBeaconPlugin"
    public let jsName = "SosBeacon"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "startAdvertising", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopAdvertising", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startPowerGesture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopPowerGesture", returnType: CAPPluginReturnPromise)
    ]

    private static let serviceUUID = CBUUID(string: "b7a1e5c0-5e2a-4c9a-9f3e-1a2b3c4d5e6f")
    private static let payloadUUID = CBUUID(string: "b7a1e5c1-5e2a-4c9a-9f3e-1a2b3c4d5e6f")
    private static let ackUUID = CBUUID(string: "b7a1e5c2-5e2a-4c9a-9f3e-1a2b3c4d5e6f")

    private var manager: CBPeripheralManager?
    private var payloadCharacteristic: CBMutableCharacteristic?
    private var ackCharacteristic: CBMutableCharacteristic?
    private var payload = Data()
    private var pendingCall: CAPPluginCall?

    @objc func startAdvertising(_ call: CAPPluginCall) {
        let text = call.getString("payload") ?? ""
        payload = text.data(using: .utf8) ?? Data()

        if manager == nil {
            manager = CBPeripheralManager(delegate: self, queue: nil)
        }

        if manager?.state == .poweredOn {
            publish(call: call)
        } else {
            pendingCall = call
        }
    }

    private func publish(call: CAPPluginCall?) {
        guard let manager = manager else { return }

        manager.stopAdvertising()
        manager.removeAllServices()

        let readChar = CBMutableCharacteristic(
            type: SosBeaconPlugin.payloadUUID,
            properties: [.read],
            value: payload,
            permissions: [.readable]
        )
        payloadCharacteristic = readChar

        let ackChar = CBMutableCharacteristic(
            type: SosBeaconPlugin.ackUUID,
            properties: [.write],
            value: nil,
            permissions: [.writeable]
        )
        ackCharacteristic = ackChar

        let service = CBMutableService(type: SosBeaconPlugin.serviceUUID, primary: true)
        service.characteristics = [readChar, ackChar]
        manager.add(service)
        manager.startAdvertising([
            CBAdvertisementDataServiceUUIDsKey: [SosBeaconPlugin.serviceUUID]
        ])

        call?.resolve(["ok": true])
    }

    @objc func stopAdvertising(_ call: CAPPluginCall) {
        manager?.stopAdvertising()
        manager?.removeAllServices()
        call.resolve(["ok": true])
    }

    /// Inicializa CBPeripheralManager para disparar el permiso de Bluetooth.
    @objc override public func requestPermissions(_ call: CAPPluginCall) {
        if manager == nil {
            manager = CBPeripheralManager(delegate: self, queue: nil)
        }
        call.resolve(["granted": true])
    }

    // iOS no permite detectar el botón de bloqueo; se resuelve con no-op y la
    // app usa el triple toque in-app como disparador.
    @objc func startPowerGesture(_ call: CAPPluginCall) {
        call.resolve(["ok": false])
    }

    @objc func stopPowerGesture(_ call: CAPPluginCall) {
        call.resolve(["ok": true])
    }

    public func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
        switch peripheral.state {
        case .poweredOn:
            if let call = pendingCall {
                pendingCall = nil
                publish(call: call)
            }
        case .unauthorized, .unsupported, .poweredOff:
            pendingCall?.reject("Bluetooth no disponible")
            pendingCall = nil
        default:
            break
        }
    }

    public func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveRead request: CBATTRequest) {
        guard request.characteristic.uuid == SosBeaconPlugin.payloadUUID else {
            peripheral.respond(to: request, withResult: .requestNotSupported)
            return
        }
        if request.offset > payload.count {
            peripheral.respond(to: request, withResult: .invalidOffset)
            return
        }
        request.value = payload.subdata(in: request.offset..<payload.count)
        peripheral.respond(to: request, withResult: .success)
    }

    public func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
        for request in requests {
            if request.characteristic.uuid == SosBeaconPlugin.ackUUID {
                let text = request.value.flatMap { String(data: $0, encoding: .utf8) } ?? ""
                notifyListeners("acknowledged", data: [
                    "payload": text,
                    "helperId": request.central.identifier.uuidString
                ])
                peripheral.respond(to: request, withResult: .success)
            } else {
                peripheral.respond(to: request, withResult: .requestNotSupported)
            }
        }
        // Un dispositivo cercano recibió la alerta: dejar de anunciar.
        peripheral.stopAdvertising()
    }
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = MyViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

import AVFoundation
import SwiftUI
import UIKit

public struct SyncCodeSheet: View {
    private enum SyncMode: String, CaseIterable, Identifiable {
        case export = "Xuất mã"
        case `import` = "Nhập mã"
        var id: String { rawValue }
    }

    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager
    @Environment(\.dismiss) private var dismiss

    @State private var mode: SyncMode = .export
    @State private var preferGzip: Bool = true
    @State private var generatedCode: String = ""
    @State private var qrImage: UIImage?
    @State private var inputCode: String = ""
    @State private var statusMessage: String?
    @State private var errorMessage: String?
    @State private var showQRScanner: Bool = false
    @State private var isBusy: Bool = false

    public init() {}

    private var palette: ReaderThemePalette {
        themeManager.activePalette
    }

    public var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Chế độ", selection: $mode) {
                        ForEach(SyncMode.allCases) { item in
                            Text(item.rawValue).tag(item)
                        }
                    }
                    .pickerStyle(.segmented)
                }

                if mode == .export {
                    exportSection
                } else {
                    importSection
                }

                if let statusMessage {
                    Section {
                        Label(statusMessage, systemImage: "checkmark.circle.fill")
                            .foregroundStyle(palette.accent)
                    }
                }

                if let errorMessage {
                    Section {
                        Label(errorMessage, systemImage: "exclamationmark.triangle.fill")
                            .foregroundStyle(.red)
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(palette.bg)
            .navigationTitle("Mã đồng bộ (TRUYENAM1)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Đóng") { dismiss() }
                }
            }
            .task {
                await generateSyncCode()
            }
            .onChange(of: preferGzip) { _, _ in
                Task { await generateSyncCode() }
            }
            .sheet(isPresented: $showQRScanner) {
                QRScannerSheet { scannedCode in
                    inputCode = scannedCode
                    showQRScanner = false
                    Task { await importSyncCode() }
                }
            }
        }
    }

    private var exportSection: some View {
        Group {
            Section {
                Toggle("Nén Gzip (TRUYENAM1Z:)", isOn: $preferGzip)
                    .tint(palette.accent)

                if let qrImage {
                    HStack {
                        Spacer()
                        Image(uiImage: qrImage)
                            .interpolation(.none)
                            .resizable()
                            .scaledToFit()
                            .frame(width: 210, height: 210)
                            .padding(12)
                            .background(Color.white, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        Spacer()
                    }
                    .padding(.vertical, 6)
                }

                if !generatedCode.isEmpty {
                    Text(generatedCode)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(palette.muted)
                        .lineLimit(4)
                        .textSelection(.enabled)
                }

                HStack(spacing: 12) {
                    Button {
                        UIPasteboard.general.string = generatedCode
                        statusMessage = "Đã sao chép mã đồng bộ (\(generatedCode.count) ký tự)."
                        errorMessage = nil
                    } label: {
                        Label("Sao chép mã", systemImage: "doc.on.doc")
                    }
                    .disabled(generatedCode.isEmpty)

                    Spacer()

                    if !generatedCode.isEmpty {
                        ShareLink(item: generatedCode) {
                            Label("Chia sẻ", systemImage: "square.and.arrow.up")
                        }
                    }
                }
            } header: {
                Text("Mã đồng bộ của thiết bị này")
            } footer: {
                Text("Bao gồm tiến độ đọc, dấu trang và giao diện đọc. Khóa API Keychain không bao giờ được xuất ra ngoài.")
            }
        }
    }

    private var importSection: some View {
        Section {
            TextEditor(text: $inputCode)
                .font(.system(size: 12, design: .monospaced))
                .frame(minHeight: 120)

            HStack {
                Button {
                    if let pasted = UIPasteboard.general.string {
                        inputCode = pasted
                    }
                } label: {
                    Label("Dán mã", systemImage: "doc.on.clipboard")
                }

                Spacer()

                Button {
                    showQRScanner = true
                } label: {
                    Label("Quét QR", systemImage: "qrcode.viewfinder")
                }
            }

            Button {
                Task { await importSyncCode() }
            } label: {
                HStack {
                    if isBusy { ProgressView().controlSize(.small) }
                    Text("Gộp tiến độ & dấu trang")
                        .fontWeight(.semibold)
                }
                .frame(maxWidth: .infinity)
            }
            .disabled(isBusy || inputCode.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        } header: {
            Text("Nhập mã TRUYENAM1: hoặc TRUYENAM1Z:")
        } footer: {
            Text("Chỉ cập nhật tiến độ mới hơn, tự động chống trùng dấu trang và giữ nguyên API key cục bộ.")
        }
    }

    private func generateSyncCode() async {
        errorMessage = nil
        do {
            let progress = try await environment.libraryStore.fetchAllProgress()
            let bookmarks = try await environment.libraryStore.fetchBookmarks(novelId: nil)
            let sanitizedSettings = environment.syncCodec.sanitizeSettings(environment.themeManager.settings)
            let payload = SyncPayload(
                v: 1,
                exportedAt: EpochMillis.now(),
                progress: progress,
                bookmarks: bookmarks,
                settings: sanitizedSettings
            )
            let code = try environment.syncCodec.encode(payload: payload, preferGzip: preferGzip)
            generatedCode = code
            qrImage = QRCodeHelper.generateUIImage(from: code, size: 512)
        } catch {
            errorMessage = "Không thể tạo mã đồng bộ: \(error.localizedDescription)"
        }
    }

    private func importSyncCode() async {
        errorMessage = nil
        statusMessage = nil
        isBusy = true
        defer { isBusy = false }

        do {
            let trimmed = inputCode.trimmingCharacters(in: .whitespacesAndNewlines)
            let payload = try environment.syncCodec.decode(code: trimmed)
            let result = try await environment.syncCodec.merge(payload: payload, into: environment.libraryStore)
            await environment.themeManager.load(from: environment.libraryStore)
            await environment.ttsController.updateSettings(environment.themeManager.settings.tts)
            await environment.refreshLibrary()
            await environment.syncWidgetSnapshot()

            statusMessage = "Đã gộp \(result.progressMerged) tiến độ, thêm \(result.bookmarksAdded) dấu trang."
        } catch {
            errorMessage = "Mã không hợp lệ: \(error.localizedDescription)"
        }
    }
}

// MARK: - Camera QR Scanner Sheet

private struct QRScannerSheet: View {
    let onCodeScanned: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var authorizationStatus = AVCaptureDevice.authorizationStatus(for: .video)

    var body: some View {
        NavigationStack {
            Group {
                switch authorizationStatus {
                case .authorized:
                    if AVCaptureDevice.default(for: .video) != nil {
                        QRCameraPreview(onScanned: onCodeScanned)
                            .ignoresSafeArea(edges: .bottom)
                            .overlay(alignment: .bottom) {
                                Text("Đưa mã QR TRUYENAM1 vào khung hình")
                                    .font(.footnote.weight(.medium))
                                    .foregroundStyle(.white)
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 8)
                                    .background(.black.opacity(0.65), in: Capsule())
                                    .padding(.bottom, 28)
                            }
                    } else {
                        cameraUnavailableView(message: "Thiết bị này không có camera khả dụng (ví dụ Simulator).")
                    }
                case .notDetermined:
                    ProgressView("Đang xin quyền camera...")
                        .task {
                            let granted = await AVCaptureDevice.requestAccess(for: .video)
                            authorizationStatus = granted ? .authorized : .denied
                        }
                default:
                    cameraUnavailableView(message: "Vui lòng cấp quyền Camera trong Cài đặt iOS để quét mã QR.")
                }
            }
            .navigationTitle("Quét mã QR")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Đóng") { dismiss() }
                }
            }
        }
    }

    private func cameraUnavailableView(message: String) -> some View {
        VStack(spacing: 14) {
            Image(systemName: "camera.fill")
                .font(.largeTitle)
                .foregroundStyle(.secondary)
            Text(message)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 24)
            if let settingsURL = URL(string: UIApplication.openSettingsURLString) {
                Link("Mở Cài đặt iOS", destination: settingsURL)
                    .buttonStyle(.borderedProminent)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

private struct QRCameraPreview: UIViewControllerRepresentable {
    let onScanned: (String) -> Void

    func makeUIViewController(context: Context) -> QRScannerViewController {
        let controller = QRScannerViewController()
        controller.onScanned = onScanned
        return controller
    }

    func updateUIViewController(_ uiViewController: QRScannerViewController, context: Context) {}
}

private final class QRScannerViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    var onScanned: ((String) -> Void)?

    private let session = AVCaptureSession()
    private var previewLayer: AVCaptureVideoPreviewLayer?
    private var didEmitCode = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        guard let device = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: device),
              session.canAddInput(input) else {
            return
        }
        session.addInput(input)

        let output = AVCaptureMetadataOutput()
        guard session.canAddOutput(output) else { return }
        session.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: .main)
        output.metadataObjectTypes = [.qr]

        let preview = AVCaptureVideoPreviewLayer(session: session)
        preview.videoGravity = .resizeAspectFill
        preview.frame = view.layer.bounds
        view.layer.addSublayer(preview)
        previewLayer = preview
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        previewLayer?.frame = view.layer.bounds
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        let captureSession = session
        DispatchQueue.global(qos: .userInitiated).async {
            if !captureSession.isRunning {
                captureSession.startRunning()
            }
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        let captureSession = session
        DispatchQueue.global(qos: .userInitiated).async {
            if captureSession.isRunning {
                captureSession.stopRunning()
            }
        }
    }

    func metadataOutput(
        _ output: AVCaptureMetadataOutput,
        didOutput metadataObjects: [AVMetadataObject],
        from connection: AVCaptureConnection
    ) {
        guard !didEmitCode,
              let object = metadataObjects.first as? AVMetadataMachineReadableCodeObject,
              let value = object.stringValue,
              !value.isEmpty else {
            return
        }
        didEmitCode = true
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        onScanned?(value)
    }
}

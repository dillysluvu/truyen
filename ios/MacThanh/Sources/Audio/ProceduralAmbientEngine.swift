import AVFoundation
import Foundation

/// Procedural zero-asset ambient audio synthesizer (`rain`, `wind`, `fireplace`)
/// generating seamless crossfaded pink/brown noise and crackle loops that can attach
/// to `DualBusAudioEngine` or run standalone with smooth gain fades.
@MainActor
public final class ProceduralAmbientEngine: AmbientAudioControlling {
    public nonisolated static let minVolume: Double = 0.05
    public nonisolated static let maxVolume: Double = 0.35
    public nonisolated static let defaultVolume: Double = 0.15
    public nonisolated static let fadeInDuration: TimeInterval = 0.40
    public nonisolated static let fadeOutDuration: TimeInterval = 0.35
    public nonisolated static let defaultSampleRate: Double = 44_100

    public private(set) var mode: AmbientSoundMode = .off
    public private(set) var volume: Double = ProceduralAmbientEngine.defaultVolume
    public private(set) var isActive: Bool = false

    public let primaryPlayerNode = AVAudioPlayerNode()
    public let secondaryPlayerNode = AVAudioPlayerNode()
    public let busMixer = AVAudioMixerNode()

    private var masterFactor: Double = 1.0
    private var attachedEngine: AVAudioEngine?
    private var standaloneEngine: AVAudioEngine?
    private let fadeTaskBox = AmbientTaskBox()
    private var activeScheduledMode: AmbientSoundMode?
    private var currentMixerVolume: Float = 0.0

    public init() {
        busMixer.outputVolume = 0.0
    }

    deinit {
        fadeTaskBox.cancel()
    }

    // MARK: - AmbientAudioControlling

    public func configure(mode: AmbientSoundMode, volume: Double) {
        self.mode = mode
        self.volume = Self.clampVolume(volume)

        if isActive {
            if mode == .off {
                disengage()
            } else {
                engage(rebuildIfNeeded: activeScheduledMode != mode)
            }
        } else {
            if mode == .off {
                disengage()
            }
        }
    }

    public func setMasterFactor(_ factor: Double) {
        self.masterFactor = Self.clampUnitFactor(factor)
        if isActive && mode != .off {
            rampBusVolume(to: Float(effectiveGain), duration: 0.12)
        }
    }

    public func start() {
        isActive = true
        guard mode != .off else {
            disengage()
            return
        }
        engage(rebuildIfNeeded: activeScheduledMode != mode)
    }

    public func pause() {
        isActive = false
        disengage()
    }

    public func stop() {
        isActive = false
        masterFactor = 1.0
        disengage()
    }

    // MARK: - Graph Attachment

    /// Attaches the ambient bus (`primaryPlayerNode` + `secondaryPlayerNode` -> `busMixer`)
    /// into a host `AVAudioEngine` (typically `DualBusAudioEngine`).
    public func attach(to engine: AVAudioEngine, destination: AVAudioNode) {
        if attachedEngine === engine { return }
        detach()

        let format = AVAudioFormat(standardFormatWithSampleRate: Self.defaultSampleRate, channels: 1)!
        engine.attach(primaryPlayerNode)
        engine.attach(secondaryPlayerNode)
        engine.attach(busMixer)

        engine.connect(primaryPlayerNode, to: busMixer, format: format)
        engine.connect(secondaryPlayerNode, to: busMixer, format: format)
        engine.connect(busMixer, to: destination, format: format)

        attachedEngine = engine

        if isActive && mode != .off {
            engage(rebuildIfNeeded: true)
        }
    }

    /// Detaches ambient nodes from any host or standalone `AVAudioEngine`.
    public func detach() {
        fadeTaskBox.cancel()
        stopPlayerNodes()

        if let engine = attachedEngine {
            if engine.attachedNodes.contains(primaryPlayerNode) { engine.detach(primaryPlayerNode) }
            if engine.attachedNodes.contains(secondaryPlayerNode) { engine.detach(secondaryPlayerNode) }
            if engine.attachedNodes.contains(busMixer) { engine.detach(busMixer) }
            attachedEngine = nil
        }

        if let standalone = standaloneEngine {
            standalone.stop()
            if standalone.attachedNodes.contains(primaryPlayerNode) { standalone.detach(primaryPlayerNode) }
            if standalone.attachedNodes.contains(secondaryPlayerNode) { standalone.detach(secondaryPlayerNode) }
            if standalone.attachedNodes.contains(busMixer) { standalone.detach(busMixer) }
            standaloneEngine = nil
        }
        activeScheduledMode = nil
    }

    // MARK: - Static DSP & Seamless Loop Buffer Generators

    public nonisolated static func clampVolume(_ volume: Double) -> Double {
        guard volume.isFinite else { return defaultVolume }
        return min(maxVolume, max(minVolume, volume))
    }

    public nonisolated static func clampUnitFactor(_ factor: Double) -> Double {
        guard factor.isFinite else { return 1.0 }
        return min(1.0, max(0.0, factor))
    }

    /// Crossfades the tail of a buffer into its head so looping is seamless with zero audible clicks.
    /// Guarantees `samples[i] == samples[count - fadeCount + i]` for `0 <= i < fadeCount`.
    public nonisolated static func applyLoopCrossfade(
        to samples: UnsafeMutablePointer<Float>,
        count: Int,
        fadeSamples: Int
    ) {
        let fadeCount = min(fadeSamples, count / 4)
        guard fadeCount > 0 else { return }
        for i in 0..<fadeCount {
            let t = Float(i) / Float(fadeCount)
            let headIdx = i
            let tailIdx = count - fadeCount + i
            let mixed = samples[headIdx] * t + samples[tailIdx] * (1.0 - t)
            samples[headIdx] = mixed
            samples[tailIdx] = mixed
        }
    }

    /// Generates a seamless mono `AVAudioPCMBuffer` of Paul Kellet pink noise blended with
    /// a leaky brown integrator (`brownWeight` in `0...1`), peak-normalized to `0.85`.
    public nonisolated static func makePinkBrownBuffer(
        sampleRate: Double = defaultSampleRate,
        durationSeconds: Double = 4.0,
        brownWeight: Double = 0.35
    ) -> AVAudioPCMBuffer? {
        let safeRate = sampleRate > 0 ? sampleRate : defaultSampleRate
        let frameCount = max(1, Int(floor(safeRate * durationSeconds)))
        guard let format = AVAudioFormat(standardFormatWithSampleRate: safeRate, channels: 1),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frameCount)),
              let channelData = buffer.floatChannelData?[0] else {
            return nil
        }

        buffer.frameLength = AVAudioFrameCount(frameCount)

        var b0: Float = 0
        var b1: Float = 0
        var b2: Float = 0
        var b3: Float = 0
        var b4: Float = 0
        var b5: Float = 0
        var b6: Float = 0
        var brown: Float = 0
        let w = Float(min(1.0, max(0.0, brownWeight)))
        var peak: Float = 0.001

        for i in 0..<frameCount {
            let white = Float.random(in: -1.0...1.0)
            b0 = 0.99886 * b0 + white * 0.0555179
            b1 = 0.99332 * b1 + white * 0.0750759
            b2 = 0.96900 * b2 + white * 0.1538520
            b3 = 0.86650 * b3 + white * 0.3104856
            b4 = 0.55000 * b4 + white * 0.5329522
            b5 = -0.7616 * b5 - white * 0.0168980
            let pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11
            b6 = white * 0.115926

            brown = (brown + 0.02 * white) / 1.02
            let sample = pink * (1.0 - w) + brown * 3.2 * w
            channelData[i] = sample
            let absVal = abs(sample)
            if absVal > peak { peak = absVal }
        }

        let norm = 0.85 / peak
        for i in 0..<frameCount {
            channelData[i] *= norm
        }

        applyLoopCrossfade(to: channelData, count: frameCount, fadeSamples: Int(floor(safeRate * 0.15)))
        return buffer
    }

    /// Generates a seamless mono `AVAudioPCMBuffer` of sparse soft fireplace crackle impulses.
    public nonisolated static func makeFireplaceCrackleBuffer(
        sampleRate: Double = defaultSampleRate,
        durationSeconds: Double = 5.0
    ) -> AVAudioPCMBuffer? {
        let safeRate = sampleRate > 0 ? sampleRate : defaultSampleRate
        let frameCount = max(1, Int(floor(safeRate * durationSeconds)))
        guard let format = AVAudioFormat(standardFormatWithSampleRate: safeRate, channels: 1),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frameCount)),
              let channelData = buffer.floatChannelData?[0] else {
            return nil
        }

        buffer.frameLength = AVAudioFrameCount(frameCount)
        memset(channelData, 0, frameCount * MemoryLayout<Float>.size)

        var idx = 0
        while idx < frameCount {
            let gap = Int(floor(safeRate * Double.random(in: 0.08...0.40)))
            idx += gap
            if idx >= frameCount { break }

            let burstLen = max(1, Int(floor(safeRate * Double.random(in: 0.0012...0.0040))))
            let amp = Float.random(in: 0.25...0.80)
            for j in 0..<burstLen where (idx + j) < frameCount {
                let decay = exp(-6.0 * Float(j) / Float(max(1, burstLen)))
                channelData[idx + j] += Float.random(in: -1.0...1.0) * amp * decay
            }
            idx += burstLen
        }

        applyLoopCrossfade(to: channelData, count: frameCount, fadeSamples: Int(floor(safeRate * 0.10)))
        return buffer
    }

    /// Generates shaped seamless buffers `(primary, secondary?)` matching the acoustic profile
    /// of `rain`, `wind`, or `fireplace` from `ambientAudio.ts`.
    public nonisolated static func makeBuffers(
        for mode: AmbientSoundMode,
        sampleRate: Double = defaultSampleRate
    ) -> (primary: AVAudioPCMBuffer?, secondary: AVAudioPCMBuffer?) {
        switch mode {
        case .off:
            return (nil, nil)
        case .rain:
            guard let buf = makePinkBrownBuffer(sampleRate: sampleRate, durationSeconds: 4.0, brownWeight: 0.35) else {
                return (nil, nil)
            }
            shapeBufferInPlace(buf, sampleRate: sampleRate, highPassHz: 180, lowPassHz: 1100, gain: 0.90)
            return (buf, nil)
        case .wind:
            guard let buf = makePinkBrownBuffer(sampleRate: sampleRate, durationSeconds: 4.5, brownWeight: 0.25) else {
                return (nil, nil)
            }
            shapeWindBufferInPlace(buf, sampleRate: sampleRate)
            return (buf, nil)
        case .fireplace:
            let rumble = makePinkBrownBuffer(sampleRate: sampleRate, durationSeconds: 4.0, brownWeight: 0.88)
            if let rumble {
                shapeBufferInPlace(rumble, sampleRate: sampleRate, highPassHz: nil, lowPassHz: 260, gain: 0.90)
            }
            let crackle = makeFireplaceCrackleBuffer(sampleRate: sampleRate, durationSeconds: 5.0)
            if let crackle {
                shapeBufferInPlace(crackle, sampleRate: sampleRate, highPassHz: 900, lowPassHz: 2400, gain: 0.28)
            }
            return (rumble, crackle)
        }
    }

    // MARK: - Private Synthesis & Playback Helpers

    private var effectiveGain: Double {
        Self.clampVolume(volume) * Self.clampUnitFactor(masterFactor)
    }

    private func ensureHostEngine() -> AVAudioEngine? {
        if let attachedEngine {
            return attachedEngine
        }
        if let standaloneEngine {
            return standaloneEngine
        }
        let engine = AVAudioEngine()
        let format = AVAudioFormat(standardFormatWithSampleRate: Self.defaultSampleRate, channels: 1)!
        engine.attach(primaryPlayerNode)
        engine.attach(secondaryPlayerNode)
        engine.attach(busMixer)
        engine.connect(primaryPlayerNode, to: busMixer, format: format)
        engine.connect(secondaryPlayerNode, to: busMixer, format: format)
        engine.connect(busMixer, to: engine.mainMixerNode, format: format)
        standaloneEngine = engine
        return engine
    }

    private func engage(rebuildIfNeeded: Bool) {
        guard mode != .off else {
            disengage()
            return
        }
        guard let engine = ensureHostEngine() else { return }

        if !engine.isRunning {
            try? engine.start()
        }

        if rebuildIfNeeded {
            stopPlayerNodes()
            let (primary, secondary) = Self.makeBuffers(for: mode, sampleRate: Self.defaultSampleRate)
            if let primary {
                primaryPlayerNode.scheduleBuffer(primary, at: nil, options: .loops, completionHandler: nil)
                primaryPlayerNode.play()
            }
            if let secondary {
                secondaryPlayerNode.scheduleBuffer(secondary, at: nil, options: .loops, completionHandler: nil)
                secondaryPlayerNode.play()
            }
            activeScheduledMode = mode
        } else {
            if !primaryPlayerNode.isPlaying { primaryPlayerNode.play() }
            if mode == .fireplace && !secondaryPlayerNode.isPlaying { secondaryPlayerNode.play() }
        }

        rampBusVolume(to: Float(effectiveGain), duration: Self.fadeInDuration)
    }

    private func disengage() {
        rampBusVolume(to: 0.0, duration: Self.fadeOutDuration) { [weak self] in
            guard let self, !self.isActive || self.mode == .off else { return }
            self.stopPlayerNodes()
            self.activeScheduledMode = nil
            if let standalone = self.standaloneEngine, standalone.isRunning {
                standalone.pause()
            }
        }
    }

    private func stopPlayerNodes() {
        if primaryPlayerNode.isPlaying {
            primaryPlayerNode.stop()
        }
        if secondaryPlayerNode.isPlaying {
            secondaryPlayerNode.stop()
        }
    }

    private func rampBusVolume(
        to target: Float,
        duration: TimeInterval,
        completion: (@MainActor () -> Void)? = nil
    ) {
        fadeTaskBox.cancel()
        let safeTarget = max(0.0, min(1.0, target))
        let startVolume = currentMixerVolume

        guard duration > 0.01 else {
            currentMixerVolume = safeTarget
            busMixer.outputVolume = safeTarget
            completion?()
            return
        }

        let steps = max(1, Int(duration / 0.02))
        let stepNs = UInt64((duration / Double(steps)) * 1_000_000_000)

        let task = Task { [weak self] in
            for step in 1...steps {
                if Task.isCancelled { return }
                try? await Task.sleep(nanoseconds: stepNs)
                if Task.isCancelled { return }
                guard let self else { return }
                let t = Float(step) / Float(steps)
                let nextVal = startVolume + (safeTarget - startVolume) * t
                self.currentMixerVolume = nextVal
                self.busMixer.outputVolume = nextVal
            }
            guard let self, !Task.isCancelled else { return }
            self.currentMixerVolume = safeTarget
            self.busMixer.outputVolume = safeTarget
            completion?()
        }
        fadeTaskBox.set(task)
    }

    private nonisolated static func shapeBufferInPlace(
        _ buffer: AVAudioPCMBuffer,
        sampleRate: Double,
        highPassHz: Double?,
        lowPassHz: Double?,
        gain: Float
    ) {
        let count = Int(buffer.frameLength)
        guard count > 0, let data = buffer.floatChannelData?[0] else { return }

        if let hp = highPassHz, hp > 0 {
            let rc = 1.0 / (2.0 * Double.pi * hp)
            let dt = 1.0 / sampleRate
            let alpha = Float(rc / (rc + dt))
            var prevIn: Float = 0
            var prevOut: Float = 0
            for i in 0..<count {
                let current = data[i]
                let out = alpha * (prevOut + current - prevIn)
                prevIn = current
                prevOut = out
                data[i] = out
            }
        }

        if let lp = lowPassHz, lp > 0 {
            let rc = 1.0 / (2.0 * Double.pi * lp)
            let dt = 1.0 / sampleRate
            let alpha = Float(dt / (rc + dt))
            var prevOut: Float = 0
            for i in 0..<count {
                let out = prevOut + alpha * (data[i] - prevOut)
                prevOut = out
                data[i] = out * gain
            }
        } else if gain != 1.0 {
            for i in 0..<count {
                data[i] *= gain
            }
        }

        // Re-crossfade after IIR filter pass so loop boundary continuity holds strictly.
        applyLoopCrossfade(to: data, count: count, fadeSamples: Int(floor(sampleRate * 0.12)))
    }

    private nonisolated static func shapeWindBufferInPlace(
        _ buffer: AVAudioPCMBuffer,
        sampleRate: Double
    ) {
        let count = Int(buffer.frameLength)
        guard count > 0, let data = buffer.floatChannelData?[0] else { return }

        let lfoFreq = 0.11
        let lpDt = 1.0 / sampleRate
        let bedAlpha = Float(lpDt / ((1.0 / (2.0 * Double.pi * 220.0)) + lpDt))
        var bedPrev: Float = 0
        var breezePrev: Float = 0
        var hpPrevIn: Float = 0
        var hpPrevOut: Float = 0
        let hpAlpha = Float((1.0 / (2.0 * Double.pi * 220.0)) / ((1.0 / (2.0 * Double.pi * 220.0)) + lpDt))

        for i in 0..<count {
            let x = data[i]
            let t = Double(i) / sampleRate
            let cutoff = 430.0 + 210.0 * sin(2.0 * Double.pi * lfoFreq * t)
            let breezeAlpha = Float(lpDt / ((1.0 / (2.0 * Double.pi * cutoff)) + lpDt))

            let hpOut = hpAlpha * (hpPrevOut + x - hpPrevIn)
            hpPrevIn = x
            hpPrevOut = hpOut

            breezePrev = breezePrev + breezeAlpha * (hpOut - breezePrev)
            bedPrev = bedPrev + bedAlpha * (x - bedPrev)

            data[i] = breezePrev * 0.85 + bedPrev * 0.28
        }

        applyLoopCrossfade(to: data, count: count, fadeSamples: Int(floor(sampleRate * 0.15)))
    }
}

private final class AmbientTaskBox: @unchecked Sendable {
    private let lock = NSLock()
    private var task: Task<Void, Never>?

    func set(_ newTask: Task<Void, Never>?) {
        lock.lock()
        task?.cancel()
        task = newTask
        lock.unlock()
    }

    func cancel() {
        lock.lock()
        let current = task
        task = nil
        lock.unlock()
        current?.cancel()
    }
}

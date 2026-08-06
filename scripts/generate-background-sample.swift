import AVFoundation
import CoreGraphics
import CoreVideo
import Foundation

let outputPath = CommandLine.arguments.dropFirst().first ?? "public/samples/linkzip-background-demo.mp4"
let outputURL = URL(fileURLWithPath: outputPath)
try? FileManager.default.removeItem(at: outputURL)

let width = 360
let height = 640
let fps: Int32 = 30
let durationSeconds = 6
let frameCount = Int(fps) * durationSeconds

let writer = try AVAssetWriter(outputURL: outputURL, fileType: .mp4)
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264,
  AVVideoWidthKey: width,
  AVVideoHeightKey: height,
  AVVideoCompressionPropertiesKey: [
    AVVideoAverageBitRateKey: 900_000,
  ],
])
input.expectsMediaDataInRealTime = false

let adaptor = AVAssetWriterInputPixelBufferAdaptor(
  assetWriterInput: input,
  sourcePixelBufferAttributes: [
    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
    kCVPixelBufferWidthKey as String: width,
    kCVPixelBufferHeightKey as String: height,
  ]
)

guard writer.canAdd(input) else { fatalError("Unable to add video input") }
writer.add(input)
guard writer.startWriting() else { fatalError(writer.error?.localizedDescription ?? "Unable to start writer") }
writer.startSession(atSourceTime: .zero)

let colorSpace = CGColorSpaceCreateDeviceRGB()
let bitmapInfo = CGBitmapInfo.byteOrder32Little.union(
  CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedFirst.rawValue)
)

func makeColor(_ hex: UInt32, alpha: CGFloat = 1) -> CGColor {
  CGColor(
    colorSpace: colorSpace,
    components: [
      CGFloat((hex >> 16) & 0xff) / 255,
      CGFloat((hex >> 8) & 0xff) / 255,
      CGFloat(hex & 0xff) / 255,
      alpha,
    ]
  )!
}

func drawFrame(_ pixelBuffer: CVPixelBuffer, frame: Int) {
  CVPixelBufferLockBaseAddress(pixelBuffer, [])
  defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, []) }
  guard let baseAddress = CVPixelBufferGetBaseAddress(pixelBuffer),
        let context = CGContext(
          data: baseAddress,
          width: width,
          height: height,
          bitsPerComponent: 8,
          bytesPerRow: CVPixelBufferGetBytesPerRow(pixelBuffer),
          space: colorSpace,
          bitmapInfo: bitmapInfo.rawValue
        ) else { return }

  let phase = CGFloat(frame) / CGFloat(frameCount) * .pi * 2
  let colors = [makeColor(0x17152f), makeColor(0x49356f), makeColor(0xff7597)] as CFArray
  let locations: [CGFloat] = [0, 0.55, 1]
  let gradient = CGGradient(colorsSpace: colorSpace, colors: colors, locations: locations)!
  let drift = sin(phase) * 80
  context.drawLinearGradient(
    gradient,
    start: CGPoint(x: CGFloat(width) * 0.15 + drift, y: 0),
    end: CGPoint(x: CGFloat(width) * 0.8 - drift * 0.35, y: CGFloat(height)),
    options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
  )

  let blobs: [(CGFloat, CGFloat, CGFloat, UInt32, CGFloat)] = [
    (0.22 + sin(phase) * 0.10, 0.20 + cos(phase) * 0.05, 180, 0x6ef3d6, 0.34),
    (0.76 + cos(phase) * 0.08, 0.42 + sin(phase * 2) * 0.06, 220, 0xffcf4a, 0.24),
    (0.42 + sin(phase + 1.8) * 0.12, 0.76 + cos(phase) * 0.05, 250, 0x8c7cff, 0.30),
  ]
  for (x, y, size, hex, alpha) in blobs {
    context.setShadow(offset: .zero, blur: 42, color: makeColor(hex, alpha: alpha))
    context.setFillColor(makeColor(hex, alpha: alpha))
    context.fillEllipse(in: CGRect(
      x: x * CGFloat(width) - size / 2,
      y: y * CGFloat(height) - size / 2,
      width: size,
      height: size
    ))
  }
  context.setShadow(offset: .zero, blur: 0, color: nil)

  for index in 0..<14 {
    let offset = CGFloat(index) * 0.73
    let x = (0.08 + CGFloat(index % 5) * 0.21 + sin(phase + offset) * 0.035) * CGFloat(width)
    let y = (0.10 + CGFloat(index / 5) * 0.31 + cos(phase + offset) * 0.035) * CGFloat(height)
    let radius: CGFloat = index.isMultiple(of: 3) ? 4 : 2.5
    context.setFillColor(makeColor(index.isMultiple(of: 2) ? 0xffffff : 0xffd7e5, alpha: 0.52))
    context.fillEllipse(in: CGRect(x: x - radius, y: y - radius, width: radius * 2, height: radius * 2))
  }

  context.setFillColor(makeColor(0xffffff, alpha: 0.10))
  context.fill(CGRect(x: 0, y: 0, width: width, height: height))
}

for frame in 0..<frameCount {
  while !input.isReadyForMoreMediaData { usleep(1_000) }
  guard let pool = adaptor.pixelBufferPool else { fatalError("Pixel buffer pool unavailable") }
  var pixelBuffer: CVPixelBuffer?
  guard CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pixelBuffer) == kCVReturnSuccess,
        let pixelBuffer else { fatalError("Unable to create pixel buffer") }
  drawFrame(pixelBuffer, frame: frame)
  let time = CMTime(value: CMTimeValue(frame), timescale: fps)
  guard adaptor.append(pixelBuffer, withPresentationTime: time) else {
    fatalError(writer.error?.localizedDescription ?? "Unable to append frame")
  }
}

input.markAsFinished()
let semaphore = DispatchSemaphore(value: 0)
writer.finishWriting { semaphore.signal() }
semaphore.wait()
guard writer.status == .completed else {
  fatalError(writer.error?.localizedDescription ?? "Video export failed")
}
print(outputURL.path)

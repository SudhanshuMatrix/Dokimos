#!/usr/bin/env swift
// SPDX-License-Identifier: Apache-2.0
// Rebuild the committed PNG assets on macOS, from the user's unchanged artwork:
//   SWIFT_MODULECACHE_PATH=/tmp/dokimos-swift-cache CLANG_MODULE_CACHE_PATH=/tmp/dokimos-clang-cache swift scripts/dokimos/generate-branding.swift
// Android and CI builds consume the committed PNGs and do not require Swift.
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import AppKit

let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let originalURL = root.appendingPathComponent("resources/branding/dokimos-logo-source.png")
guard let source = CGImageSourceCreateWithURL(originalURL as CFURL, nil),
      let original = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
    fatalError("Run from the repository root; the original Dokimos PNG is required.")
}
let width = original.width
let height = original.height
let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
let format = CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue
func context(_ width: Int, _ height: Int) -> CGContext {
    CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
              bytesPerRow: width * 4, space: colorSpace, bitmapInfo: format)!
}
let decoded = context(width, height)
decoded.draw(original, in: CGRect(x: 0, y: 0, width: width, height: height))
let pixels = decoded.data!.bindMemory(to: UInt8.self, capacity: width * height * 4)
var mask = [UInt8](repeating: 0, count: width * height * 4)
var left = width, right = 0, top = height, bottom = 0
// The supplied source is a white mark on black. Transfer brightness to alpha,
// preserving its antialiasing and subtle texture without tracing/redrawing it.
// Ignore only very dark background noise (below 1/8 brightness).
for y in 0..<height {
    for x in 0..<width {
        let p = (y * width + x) * 4
        let value = UInt8((Int(pixels[p]) * 54 + Int(pixels[p + 1]) * 183 + Int(pixels[p + 2]) * 19) / 256)
        if value < 32 { continue }
        mask[p] = value; mask[p + 1] = value; mask[p + 2] = value; mask[p + 3] = value
        left = min(left, x); right = max(right, x)
        top = min(top, y); bottom = max(bottom, y)
    }
}
let centerX = Double(left + right) / 2
let centerY = Double(top + bottom) / 2
var maxRadius = 0.0
for y in top...bottom {
    for x in left...right where mask[(y * width + x) * 4 + 3] > 0 {
        maxRadius = max(maxRadius, hypot(Double(x) - centerX, Double(y) - centerY))
    }
}
let maskProvider = CGDataProvider(data: Data(mask) as CFData)!
let logo = CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32,
                   bytesPerRow: width * 4, space: colorSpace,
                   bitmapInfo: CGBitmapInfo(rawValue: format), provider: maskProvider,
                   decode: nil, shouldInterpolate: true, intent: .defaultIntent)!

func render(size: Int, background: Bool, scale: Double) -> CGImage {
    let canvas = context(size, size)
    if background {
        canvas.setFillColor(CGColor(gray: 0, alpha: 1))
        canvas.fill(CGRect(x: 0, y: 0, width: size, height: size))
    }
    canvas.interpolationQuality = .high
    // Bitmap coordinates have the same orientation in the sampled mask and
    // image draw. Center the artwork rather than its asymmetric source padding.
    let x = Double(size) / 2 - (centerX + 0.5) * scale
    let y = Double(size) / 2 - (centerY + 0.5) * scale
    canvas.draw(logo, in: CGRect(x: x, y: y, width: Double(width) * scale, height: Double(height) * scale))
    return canvas.makeImage()!
}
func square(_ size: Int, coverage: Double = 0.72, black: Bool = true) -> CGImage {
    let scale = Double(size) * coverage / Double(max(right - left + 1, bottom - top + 1))
    return render(size: size, background: black, scale: scale)
}
func circular(_ size: Int, radius: Double, black: Bool = false) -> CGImage {
    render(size: size, background: black, scale: (Double(size) * radius - 1) / maxRadius)
}
func save(_ image: CGImage, _ path: String) {
    let url = root.appendingPathComponent(path)
    try! FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    let output = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(output, image, nil)
    precondition(CGImageDestinationFinalize(output), "Could not save \(path)")
}

save(square(1024), "resources/icon.png")
save(square(512), "src/assets/icon/icon.png")
save(square(64), "src/assets/icon/favicon.png")
save(square(512), "src/assets/img/login_logo.png")
save(square(256), "src/assets/img/top_logo.png")
save(circular(432, radius: 32.0 / 108), "resources/android/icon-foreground.png")
save(circular(960, radius: 96.0 / 288), "resources/android/splash-icon.png")
// Retained for tooling that consumes a full-screen splash master.
save(square(2732, coverage: 0.30), "resources/splash.png")

let densities = [("ldpi", 36, 81), ("mdpi", 48, 108), ("hdpi", 72, 162),
                 ("xhdpi", 96, 216), ("xxhdpi", 144, 324), ("xxxhdpi", 192, 432)]
for (density, legacy, foreground) in densities {
    save(square(legacy), "resources/android/icon-\(density).png")
    save(circular(foreground, radius: 32.0 / 108), "resources/android/icon-foreground-\(density).png")
}
for (density, size) in [("ldpi", 18), ("mdpi", 24), ("hdpi", 36), ("xhdpi", 48)] {
    save(square(size, coverage: 0.90, black: false), "resources/android/icon/drawable-\(density)-smallicon.png")
}

// Preserve the original SVG entry point, embedding the exact uploaded image.
let base64 = try! Data(contentsOf: originalURL).base64EncodedString()
let svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1024\" height=\"1024\" viewBox=\"0 0 1024 1024\"><image width=\"1024\" height=\"1024\" href=\"data:image/png;base64,\(base64)\"/></svg>\n"
try! svg.write(to: root.appendingPathComponent("resources/dokimos-icon.svg"), atomically: true, encoding: .utf8)

// Review sheet: previews launcher masks, splash and in-app brand assets.
let preview = context(1200, 400)
preview.setFillColor(CGColor(red: 0.94, green: 0.95, blue: 0.97, alpha: 1))
preview.fill(CGRect(x: 0, y: 0, width: 1200, height: 400))
let examples: [(String, CGImage, Bool)] = [
    ("Legacy launcher", square(240), false),
    ("Adaptive circle", circular(240, radius: 32.0 / 108, black: true), true),
    ("Android splash", circular(240, radius: 96.0 / 288, black: true), false),
    ("In-app logo", square(240), false),
]
for (index, example) in examples.enumerated() {
    let x = CGFloat(index * 300 + 30)
    let rect = CGRect(x: x, y: 105, width: 240, height: 240)
    preview.saveGState()
    if example.2 { preview.addEllipse(in: rect); preview.clip() }
    preview.draw(example.1, in: rect)
    preview.restoreGState()
    let text = NSAttributedString(string: example.0, attributes: [
        .font: NSFont.systemFont(ofSize: 18), .foregroundColor: NSColor.black,
    ])
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: preview, flipped: false)
    text.draw(at: NSPoint(x: x, y: 60))
    NSGraphicsContext.restoreGraphicsState()
}
save(preview.makeImage()!, "artifacts/dokimos-branding-preview.png")
print("Generated Dokimos branding from unchanged source \(width)×\(height).")
print("Artwork bounds: \(left),\(top)–\(right),\(bottom); radius \(maxRadius).")

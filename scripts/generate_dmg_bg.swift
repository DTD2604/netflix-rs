#!/usr/bin/env swift
import AppKit
import CoreGraphics
import Foundation

guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: generate_dmg_bg.swift <output_png_path>\n", stderr)
    exit(1)
}
let outPath = CommandLine.arguments[1]

let canvasW: CGFloat = 1200
let canvasH: CGFloat = 800
let viewW: CGFloat = 660
let viewH: CGFloat = 400

func cgY(_ topDownY: CGFloat) -> CGFloat {
    return canvasH - topDownY
}

let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: Int(canvasW),
    pixelsHigh: Int(canvasH),
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
)!

NSGraphicsContext.saveGraphicsState()
let ctx = NSGraphicsContext(bitmapImageRep: rep)!
NSGraphicsContext.current = ctx
let cg = ctx.cgContext

cg.setAllowsAntialiasing(true)
cg.setShouldAntialias(true)

let cs = CGColorSpaceCreateDeviceRGB()

// 1. Deep dark obsidian canvas (zero white edges ever)
NSColor(calibratedRed: 0.035, green: 0.035, blue: 0.042, alpha: 1.0).setFill()
NSRect(x: 0, y: 0, width: canvasW, height: canvasH).fill()

let bgGrad = CGGradient(
    colorsSpace: cs,
    colors: [
        NSColor(calibratedRed: 0.095, green: 0.095, blue: 0.115, alpha: 1.0).cgColor,
        NSColor(calibratedRed: 0.035, green: 0.035, blue: 0.042, alpha: 1.0).cgColor
    ] as CFArray,
    locations: [0.0, 1.0]
)!
cg.drawLinearGradient(
    bgGrad,
    start: CGPoint(x: viewW / 2, y: canvasH),
    end: CGPoint(x: viewW / 2, y: canvasH - viewH),
    options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
)

// 2. Smooth red ambient glow centered behind the arrow
let glowGrad = CGGradient(
    colorsSpace: cs,
    colors: [
        NSColor(calibratedRed: 0.90, green: 0.04, blue: 0.08, alpha: 0.16).cgColor,
        NSColor(calibratedRed: 0.90, green: 0.04, blue: 0.08, alpha: 0.0).cgColor
    ] as CFArray,
    locations: [0.0, 1.0]
)!
cg.drawRadialGradient(
    glowGrad,
    startCenter: CGPoint(x: viewW / 2, y: cgY(188)),
    startRadius: 0,
    endCenter: CGPoint(x: viewW / 2, y: cgY(188)),
    endRadius: 210,
    options: []
)

// 3. Sleek Netflix-red arrow pointing from Netflix.app to Applications (no border, no pill)
let arrowY = cgY(190)
let arrowPath = NSBezierPath()
arrowPath.move(to: CGPoint(x: 288, y: arrowY))
arrowPath.line(to: CGPoint(x: 368, y: arrowY))
arrowPath.lineWidth = 5.5
arrowPath.lineCapStyle = .round
NSColor(calibratedRed: 0.92, green: 0.08, blue: 0.12, alpha: 0.96).setStroke()
arrowPath.stroke()

let headPath = NSBezierPath()
headPath.move(to: CGPoint(x: 354, y: arrowY + 13))
headPath.line(to: CGPoint(x: 372, y: arrowY))
headPath.line(to: CGPoint(x: 354, y: arrowY - 13))
headPath.lineWidth = 5.5
headPath.lineCapStyle = .round
headPath.lineJoinStyle = .round
NSColor(calibratedRed: 0.92, green: 0.08, blue: 0.12, alpha: 0.96).setStroke()
headPath.stroke()

// 4. Clean pure-white icon labels (no background pill, no dashed border)
let labelAttrs: [NSAttributedString.Key: Any] = [
    .font: NSFont.systemFont(ofSize: 14, weight: .semibold),
    .foregroundColor: NSColor(white: 0.97, alpha: 0.95)
]

let leftLabel = "Netflix" as NSString
let leftSize = leftLabel.size(withAttributes: labelAttrs)
leftLabel.draw(at: CGPoint(x: 175 - leftSize.width / 2, y: cgY(298)), withAttributes: labelAttrs)

let rightLabel = "Applications" as NSString
let rightSize = rightLabel.size(withAttributes: labelAttrs)
rightLabel.draw(at: CGPoint(x: 485 - rightSize.width / 2, y: cgY(298)), withAttributes: labelAttrs)

// 5. Title text at top
let titleAttrs: [NSAttributedString.Key: Any] = [
    .font: NSFont.systemFont(ofSize: 21, weight: .bold),
    .foregroundColor: NSColor(white: 0.97, alpha: 0.96)
]
let title = "Netflix for macOS" as NSString
let titleSize = title.size(withAttributes: titleAttrs)
title.draw(at: CGPoint(x: (viewW - titleSize.width) / 2, y: cgY(64)), withAttributes: titleAttrs)

// 6. Subtitle hint at bottom
let hintAttrs: [NSAttributedString.Key: Any] = [
    .font: NSFont.systemFont(ofSize: 13, weight: .medium),
    .foregroundColor: NSColor(white: 0.92, alpha: 0.58)
]
let hint = "Kéo biểu tượng Netflix vào thư mục Applications để cài đặt" as NSString
let hintSize = hint.size(withAttributes: hintAttrs)
hint.draw(at: CGPoint(x: (viewW - hintSize.width) / 2, y: cgY(362)), withAttributes: hintAttrs)

NSGraphicsContext.restoreGraphicsState()

guard let pngData = rep.representation(using: .png, properties: [:]) else {
    fputs("Failed to encode DMG background PNG\n", stderr)
    exit(1)
}
try pngData.write(to: URL(fileURLWithPath: outPath))
print("Generated DMG background at \(outPath)")

#!/usr/bin/env swift
import AppKit
import CoreGraphics
import Foundation

// Renders a crisp 1024x1024 macOS-style Netflix icon PNG using CoreGraphics.
guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: generate_icon.swift <output_png_path>\n", stderr)
    exit(1)
}
let outPath = CommandLine.arguments[1]

let size: CGFloat = 1024
let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: Int(size),
    pixelsHigh: Int(size),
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

// macOS Big Sur+ icon inset (approx 100px padding on 1024 canvas -> 824x824 rounded tile)
let tileRect = CGRect(x: 100, y: 100, width: 824, height: 824)
let cornerRadius: CGFloat = 185

// Outer soft drop shadow
cg.saveGState()
cg.setShadow(offset: CGSize(width: 0, height: -18), blur: 34, color: NSColor(white: 0, alpha: 0.45).cgColor)
let bgPath = NSBezierPath(roundedRect: tileRect, xRadius: cornerRadius, yRadius: cornerRadius)
NSColor(calibratedRed: 0.06, green: 0.06, blue: 0.07, alpha: 1.0).setFill()
bgPath.fill()
cg.restoreGState()

// Clip to rounded tile
cg.saveGState()
bgPath.addClip()

// Subtle dark vertical gradient background
let cs = CGColorSpaceCreateDeviceRGB()
let bgGrad = CGGradient(
    colorsSpace: cs,
    colors: [
        NSColor(calibratedRed: 0.13, green: 0.13, blue: 0.15, alpha: 1.0).cgColor,
        NSColor(calibratedRed: 0.04, green: 0.04, blue: 0.05, alpha: 1.0).cgColor
    ] as CFArray,
    locations: [0.0, 1.0]
)!
cg.drawLinearGradient(
    bgGrad,
    start: CGPoint(x: 512, y: 924),
    end: CGPoint(x: 512, y: 100),
    options: []
)

// Subtle red ambient glow behind the N
let glowGrad = CGGradient(
    colorsSpace: cs,
    colors: [
        NSColor(calibratedRed: 0.90, green: 0.04, blue: 0.08, alpha: 0.24).cgColor,
        NSColor(calibratedRed: 0.90, green: 0.04, blue: 0.08, alpha: 0.0).cgColor
    ] as CFArray,
    locations: [0.0, 1.0]
)!
cg.drawRadialGradient(
    glowGrad,
    startCenter: CGPoint(x: 512, y: 512),
    startRadius: 20,
    endCenter: CGPoint(x: 512, y: 512),
    endRadius: 380,
    options: []
)

// Netflix "N" ribbon geometry (centered in 1024x1024)
let leftX: CGFloat = 342
let rightX: CGFloat = 682
let barW: CGFloat = 104
let bottomY: CGFloat = 248
let topY: CGFloat = 776

let darkRed = NSColor(calibratedRed: 0.69, green: 0.03, blue: 0.06, alpha: 1.0)
let brightRedTop = NSColor(calibratedRed: 0.96, green: 0.05, blue: 0.10, alpha: 1.0)
let brightRedBot = NSColor(calibratedRed: 0.85, green: 0.03, blue: 0.07, alpha: 1.0)

// Left vertical pillar (darker red)
let leftPillar = NSBezierPath()
leftPillar.move(to: CGPoint(x: leftX, y: bottomY))
leftPillar.line(to: CGPoint(x: leftX + barW, y: bottomY + 12))
leftPillar.line(to: CGPoint(x: leftX + barW, y: topY))
leftPillar.line(to: CGPoint(x: leftX, y: topY))
leftPillar.close()
darkRed.setFill()
leftPillar.fill()

// Right vertical pillar (darker red)
let rightPillar = NSBezierPath()
rightPillar.move(to: CGPoint(x: rightX - barW, y: bottomY + 12))
rightPillar.line(to: CGPoint(x: rightX, y: bottomY))
rightPillar.line(to: CGPoint(x: rightX, y: topY))
rightPillar.line(to: CGPoint(x: rightX - barW, y: topY))
rightPillar.close()
darkRed.setFill()
rightPillar.fill()

// Diagonal ribbon (bright Netflix red with crisp drop shadow over the pillars)
cg.saveGState()
cg.setShadow(offset: CGSize(width: 0, height: 0), blur: 28, color: NSColor(white: 0, alpha: 0.65).cgColor)
let diag = NSBezierPath()
diag.move(to: CGPoint(x: leftX, y: topY))
diag.line(to: CGPoint(x: leftX + barW, y: topY))
diag.line(to: CGPoint(x: rightX, y: bottomY))
diag.line(to: CGPoint(x: rightX - barW, y: bottomY + 12))
diag.close()

cg.saveGState()
diag.addClip()
let diagGrad = CGGradient(
    colorsSpace: cs,
    colors: [brightRedTop.cgColor, brightRedBot.cgColor] as CFArray,
    locations: [0.0, 1.0]
)!
cg.drawLinearGradient(
    diagGrad,
    start: CGPoint(x: leftX, y: topY),
    end: CGPoint(x: rightX, y: bottomY),
    options: []
)
cg.restoreGState()
cg.restoreGState()

// Subtle inner top highlight border on macOS tile
let borderPath = NSBezierPath(roundedRect: tileRect.insetBy(dx: 2, dy: 2), xRadius: cornerRadius - 2, yRadius: cornerRadius - 2)
borderPath.lineWidth = 4
NSColor(white: 1.0, alpha: 0.10).setStroke()
borderPath.stroke()

cg.restoreGState()
NSGraphicsContext.restoreGraphicsState()

guard let pngData = rep.representation(using: .png, properties: [:]) else {
    fputs("Failed to encode PNG\n", stderr)
    exit(1)
}
try pngData.write(to: URL(fileURLWithPath: outPath))
print("Generated icon PNG at \(outPath)")

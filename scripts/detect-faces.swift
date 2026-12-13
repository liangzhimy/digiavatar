import Foundation
import Vision
import AppKit

// Usage: swift crop-faces-head-only.swift <inputDir> <manifestJsonPath>
// Inspects each listed image file using Apple Vision VNDetectFaceRectanglesRequest
// and outputs JSON lines: { "file": "...", "faces": N, "x": ..., "y": ..., "w": ..., "h": ..., "imgW": ..., "imgH": ... }
// Normalized coordinates use TOP-LEFT origin (0..1) for easy sharp extraction.

let args = CommandLine.arguments
guard args.count >= 2 else {
  fputs("Usage: crop-faces <jsonFileListPath>\n", stderr)
  exit(1)
}

let listPath = args[1]
guard let listData = FileManager.default.contents(atPath: listPath),
      let files = try? JSONSerialization.jsonObject(with: listData) as? [String] else {
  fputs("Failed to read file list\n", stderr)
  exit(1)
}

struct FaceResult: Encodable {
  let file: String
  let faces: Int
  let imgW: Int
  let imgH: Int
  let x: Double
  let y: Double
  let w: Double
  let h: Double
}

let encoder = JSONEncoder()

for filePath in files {
  autoreleasepool {
    guard let img = NSImage(contentsOfFile: filePath),
          let cgImg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
      let r = FaceResult(file: filePath, faces: -1, imgW: 0, imgH: 0, x: 0, y: 0, w: 0, h: 0)
      if let d = try? encoder.encode(r), let s = String(data: d, encoding: .utf8) { print(s) }
      return
    }

    let req = VNDetectFaceRectanglesRequest()
    let handler = VNImageRequestHandler(cgImage: cgImg, options: [:])
    do {
      try handler.perform([req])
      let obs = (req.results ?? []).sorted { ($0.boundingBox.width * $0.boundingBox.height) > ($1.boundingBox.width * $1.boundingBox.height) }
      // Ignore tiny background faces (< 12% of largest face area)
      let significant: [VNFaceObservation]
      if let first = obs.first {
        let maxArea = first.boundingBox.width * first.boundingBox.height
        significant = obs.filter { ($0.boundingBox.width * $0.boundingBox.height) >= maxArea * 0.18 }
      } else {
        significant = []
      }

      if let primary = significant.first {
        let bb = primary.boundingBox
        // Vision uses bottom-left origin -> convert to top-left origin
        let topY = 1.0 - bb.origin.y - bb.size.height
        let r = FaceResult(
          file: filePath,
          faces: significant.count,
          imgW: cgImg.width,
          imgH: cgImg.height,
          x: Double(bb.origin.x),
          y: Double(topY),
          w: Double(bb.size.width),
          h: Double(bb.size.height)
        )
        if let d = try? encoder.encode(r), let s = String(data: d, encoding: .utf8) { print(s) }
      } else {
        let r = FaceResult(file: filePath, faces: 0, imgW: cgImg.width, imgH: cgImg.height, x: 0, y: 0, w: 0, h: 0)
        if let d = try? encoder.encode(r), let s = String(data: d, encoding: .utf8) { print(s) }
      }
    } catch {
      let r = FaceResult(file: filePath, faces: -1, imgW: cgImg.width, imgH: cgImg.height, x: 0, y: 0, w: 0, h: 0)
      if let d = try? encoder.encode(r), let s = String(data: d, encoding: .utf8) { print(s) }
    }
  }
}

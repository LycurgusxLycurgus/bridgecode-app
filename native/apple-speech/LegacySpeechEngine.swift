// For hosts with pre-26 command line tools. Never fall back to network recognition.
import Foundation
import Speech

enum AppleSpeechEngine {
  enum Failure: LocalizedError {
    case unavailable
    case unsupportedLocale(String)
    case unknownAssetStatus

    var errorDescription: String? {
      switch self {
      case .unavailable: return "On-device speech recognition is unavailable."
      case .unsupportedLocale(let locale): return "Locale not supported: \(locale)"
      case .unknownAssetStatus: return "Speech recognition did not return a result."
      }
    }
  }

  static func supportedLocales() async throws -> [String] {
    SFSpeechRecognizer.supportedLocales().compactMap { locale in
      guard let recognizer = SFSpeechRecognizer(locale: locale),
            recognizer.supportsOnDeviceRecognition else { return nil }
      return recognizer.locale.identifier(.bcp47)
    }.sorted()
  }

  private static func recognizer(for identifier: String) throws -> SFSpeechRecognizer {
    let locale = Locale(identifier: identifier)
    guard let recognizer = SFSpeechRecognizer(locale: locale),
          recognizer.locale.language.languageCode == locale.language.languageCode,
          recognizer.supportsOnDeviceRecognition else { throw Failure.unsupportedLocale(identifier) }
    guard recognizer.isAvailable else { throw Failure.unavailable }
    return recognizer
  }

  static func prepare(_ identifier: String) async throws -> String {
    try recognizer(for: identifier).locale.identifier(.bcp47)
  }

  static func transcribe(_ identifier: String, file: URL) async throws -> String {
    let recognizer = try recognizer(for: identifier)
    let request = SFSpeechURLRecognitionRequest(url: file)
    request.requiresOnDeviceRecognition = true
    request.shouldReportPartialResults = false
    request.addsPunctuation = true
    var task: SFSpeechRecognitionTask?
    defer { task?.cancel() }
    // A final result can be followed by an error. Finish the stream only once.
    let results = AsyncThrowingStream<String, Error> { continuation in
      task = recognizer.recognitionTask(with: request) { result, error in
        if let result, result.isFinal {
          continuation.yield(result.bestTranscription.formattedString)
          continuation.finish()
        } else if let error {
          continuation.finish(throwing: error)
        }
      }
    }
    for try await text in results { return text }
    throw Failure.unknownAssetStatus
  }
}

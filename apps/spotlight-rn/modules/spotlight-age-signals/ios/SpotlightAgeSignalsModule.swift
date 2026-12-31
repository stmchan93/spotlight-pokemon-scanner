import DeclaredAgeRange
import ExpoModulesCore
import UIKit

/// Contract shared with Android: { status, lower?, upper? }.
/// status: notRequired | shared | declined | unavailable
public final class SpotlightAgeSignalsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SpotlightAgeSignals")

    // alwaysAsk skips "does a law apply here?" so beta testers anywhere can see the prompt.
    AsyncFunction("requestAgeRange") { (alwaysAsk: Bool) -> [String: Any] in
      guard #available(iOS 26.2, *) else {
        // Before 26.2 the system can't say whether the law applies to this person.
        return ["status": "unavailable"]
      }
      do {
        if !alwaysAsk {
          guard try await Self.isRequired() else {
            return ["status": "notRequired"]
          }
        }
        guard let viewController = await MainActor.run(body: { [appContext] in
          appContext?.utilities?.currentViewController()
        }) else {
          return ["status": "unavailable"]
        }
        let response = try await AgeRangeService.shared.requestAgeRange(
          ageGates: 13, 16, 18, in: viewController
        )
        switch response {
        case .declinedSharing:
          return ["status": "declined"]
        case .sharing(let range):
          var result: [String: Any] = ["status": "shared"]
          if let lower = range.lowerBound { result["lower"] = lower }
          if let upper = range.upperBound { result["upper"] = upper }
          return result
        @unknown default:
          return ["status": "unavailable"]
        }
      } catch AgeRangeService.Error.notAvailable {
        return ["status": "unavailable"]
      }
    }
  }

  @available(iOS 26.2, *)
  private static func isRequired() async throws -> Bool {
    if #available(iOS 26.4, *) {
      return try await AgeRangeService.shared.requiredRegulatoryFeatures
        .contains(.declaredAgeRangeRequired)
    }
    return try await AgeRangeService.shared.isEligibleForAgeFeatures
  }
}

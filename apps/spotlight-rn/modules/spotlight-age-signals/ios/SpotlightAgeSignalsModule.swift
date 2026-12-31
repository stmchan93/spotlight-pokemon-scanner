import DeclaredAgeRange
import ExpoModulesCore
import PermissionKit
import UIKit

/// Contract shared with Android: { status, lower?, upper? }.
/// status: notRequired | shared | declined | unavailable
public final class SpotlightAgeSignalsModule: Module {
  private var parentAnswers: Task<Void, Never>?

  public func definition() -> ModuleDefinition {
    Name("SpotlightAgeSignals")

    Events("onParentAnswer")

    // A parent answers on their own phone, minutes or days later.
    OnStartObserving {
      guard #available(iOS 26.2, *) else { return }
      self.parentAnswers = Task { [weak self] in
        for await response in AskCenter.shared.responses(for: SignificantAppUpdateTopic.self) {
          self?.sendEvent("onParentAnswer", ["approved": response.choice.answer == .approval])
        }
      }
    }

    OnStopObserving {
      self.parentAnswers?.cancel()
      self.parentAnswers = nil
    }

    /// Who has to hear about a big change here (such as a new way to pay): none | adult | parent
    AsyncFunction("getChangeNoticeKind") { () -> String in
      guard #available(iOS 26.4, *) else {
        return "none"
      }
      let required = try await AgeRangeService.shared.requiredRegulatoryFeatures
      if required.contains(.significantAppChangeRequiresParentalConsent) {
        return "parent"
      }
      return required.contains(.significantAppChangeRequiresAdultNotification) ? "adult" : "none"
    }

    AsyncFunction("showAdultChangeNotice") { (description: String) in
      guard #available(iOS 26.4, *) else { return }
      let scene = await MainActor.run { [appContext] in
        appContext?.utilities?.currentViewController()?.view.window?.windowScene
      }
      guard let scene else { throw Exception(name: "ERR_NO_WINDOW", description: "No window to show the notice in") }
      try await AgeRangeService.shared.showSignificantUpdateAcknowledgment(
        in: scene, updateDescription: description
      )
    }

    AsyncFunction("askParentAboutChange") { (description: String) in
      guard #available(iOS 26.2, *) else { return }
      let viewController = await MainActor.run { [appContext] in
        appContext?.utilities?.currentViewController()
      }
      guard let viewController else { throw Exception(name: "ERR_NO_WINDOW", description: "No screen to ask from") }
      try await AskCenter.shared.ask(
        PermissionQuestion(significantAppUpdateTopic: SignificantAppUpdateTopic(description: description)),
        in: viewController
      )
    }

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

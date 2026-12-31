package expo.modules.spotlightagesignals

import com.google.android.play.agesignals.AgeSignalsAccessRequest
import com.google.android.play.agesignals.AgeSignalsException
import com.google.android.play.agesignals.AgeSignalsManager
import com.google.android.play.agesignals.AgeSignalsRequest
import com.google.android.play.agesignals.ApplicableAgeFeaturesRequest
import com.google.android.play.agesignals.model.AgeSignalsStatus
import com.google.android.play.agesignals.model.ApplicableAgeFeature
import com.google.android.play.agesignals.model.SignificantChangeStatus
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Contract shared with iOS: { status, lower?, upper?, parentApproved? (Android only) }.
 * status: notRequired | shared | declined | unavailable
 */
class SpotlightAgeSignalsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SpotlightAgeSignals")

    // alwaysAsk skips "does a law apply here?" so beta testers anywhere can see the prompt.
    AsyncFunction("requestAgeRange") { alwaysAsk: Boolean, promise: Promise ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val manager = createAgeSignalsManager(context.applicationContext)

      if (alwaysAsk) {
        requestAccess(manager, promise)
        return@AsyncFunction
      }

      manager.getApplicableAgeFeatures(ApplicableAgeFeaturesRequest.builder().build())
        .addOnCanceledListener { promise.resolve(status("unavailable")) }
        .addOnFailureListener { fail(promise, it) }
        .addOnSuccessListener { result ->
          if (result.features().contains(ApplicableAgeFeature.MANDATORY_SHARING)) {
            requestAccess(manager, promise)
          } else {
            promise.resolve(status("notRequired"))
          }
        }
    }
  }

  // Play shows its consent screen only when the person hasn't answered yet.
  private fun requestAccess(manager: AgeSignalsManager, promise: Promise) {
    val activity = appContext.currentActivity
    if (activity == null) {
      promise.resolve(status("unavailable"))
      return
    }
    manager.requestAgeSignalsAccess(AgeSignalsAccessRequest.builder().setActivity(activity).build())
      .addOnCanceledListener { promise.resolve(status("declined")) }
      .addOnFailureListener { fail(promise, it) }
      .addOnSuccessListener { access ->
        if (access.ageSignalsStatus() == AgeSignalsStatus.SHARED) {
          readAge(manager, promise)
        } else {
          promise.resolve(status("declined"))
        }
      }
  }

  private fun readAge(manager: AgeSignalsManager, promise: Promise) {
    manager.checkAgeSignals(AgeSignalsRequest.builder().build())
      .addOnCanceledListener { promise.resolve(status("unavailable")) }
      .addOnFailureListener { fail(promise, it) }
      .addOnSuccessListener { result ->
        promise.resolve(
          mapOf(
            "status" to "shared",
            "lower" to result.ageLower(),
            "upper" to result.ageUpper(),
            // Set once a big change was announced in Play Console and a parent has to approve it.
            "parentApproved" to when (result.significantChangeStatus()) {
              SignificantChangeStatus.APPROVED -> true
              SignificantChangeStatus.PENDING, SignificantChangeStatus.DECLINED -> false
              else -> null
            }
          )
        )
      }
  }

  private fun status(value: String) = mapOf("status" to value)

  // Play errors (old Play Store, sideloaded app, offline) mean "no answer", not a crash.
  private fun fail(promise: Promise, error: Exception) {
    if (error is AgeSignalsException) {
      promise.resolve(status("unavailable"))
    } else {
      promise.reject("ERR_AGE_SIGNALS", error.message, error)
    }
  }
}

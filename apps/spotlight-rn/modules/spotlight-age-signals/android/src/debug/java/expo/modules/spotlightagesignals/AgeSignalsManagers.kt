package expo.modules.spotlightagesignals

import android.content.Context
import com.google.android.play.agesignals.AgeSignalsAccessResult
import com.google.android.play.agesignals.AgeSignalsException
import com.google.android.play.agesignals.AgeSignalsManager
import com.google.android.play.agesignals.AgeSignalsManagerFactory
import com.google.android.play.agesignals.AgeSignalsResult
import com.google.android.play.agesignals.ApplicableAgeFeaturesResult
import com.google.android.play.agesignals.model.AgeSignalsErrorCode
import com.google.android.play.agesignals.model.AgeSignalsStatus
import com.google.android.play.agesignals.model.ApplicableAgeFeature
import com.google.android.play.agesignals.model.SignificantChangeStatus
import com.google.android.play.agesignals.testing.FakeAgeSignalsManager

/**
 * Debug builds only (the release source set has the real one). Google Play answers only on real
 * phones, so an emulator can fake it:
 *   adb shell setprop debug.ekalight.age 0-12 | 13-15 | 16-17 | 18 | declined | none | error
 * Add /pending, /declined or /approved for a parent's answer to a big change: 13-15/pending
 */
internal fun createAgeSignalsManager(context: Context): AgeSignalsManager {
  val fake = Runtime.getRuntime().exec(arrayOf("getprop", "debug.ekalight.age"))
    .inputStream.bufferedReader().readText().trim()
  if (fake.isEmpty()) {
    return AgeSignalsManagerFactory.create(context)
  }
  return FakeAgeSignalsManager().apply {
    if (fake == "error") {
      setNextApplicableAgeFeaturesException(AgeSignalsException(AgeSignalsErrorCode.NETWORK_ERROR))
      return@apply
    }
    val features = if (fake == "none") emptySet() else setOf(ApplicableAgeFeature.MANDATORY_SHARING)
    setNextApplicableAgeFeaturesResult(
      ApplicableAgeFeaturesResult.builder().setFeatures(features).build()
    )
    val status = if (fake == "declined") AgeSignalsStatus.NOT_SHARED else AgeSignalsStatus.SHARED
    setNextAgeSignalsAccessResult(AgeSignalsAccessResult.builder().setAgeSignalsStatus(status).build())
    val ages = fake.substringBefore("/").split("-").map { it.toIntOrNull() }
    setNextAgeSignalsResult(
      AgeSignalsResult.builder().setAgeLower(ages[0]).setAgeUpper(ages.getOrNull(1))
        .setSignificantChangeStatus(
          when (fake.substringAfter("/", "")) {
            "pending" -> SignificantChangeStatus.PENDING
            "declined" -> SignificantChangeStatus.DECLINED
            "approved" -> SignificantChangeStatus.APPROVED
            else -> null
          }
        ).build()
    )
  }
}

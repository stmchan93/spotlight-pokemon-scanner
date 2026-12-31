package expo.modules.spotlightagesignals

import android.content.Context
import com.google.android.play.agesignals.AgeSignalsManager
import com.google.android.play.agesignals.AgeSignalsManagerFactory

internal fun createAgeSignalsManager(context: Context): AgeSignalsManager =
  AgeSignalsManagerFactory.create(context)

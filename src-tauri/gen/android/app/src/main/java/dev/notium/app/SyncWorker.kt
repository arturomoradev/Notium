package dev.notium.app

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.util.Log
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/** Periodic background sync: one Rust sync cycle per run, with the app open or not. */
class SyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    setMetered(connectivity(applicationContext).isActiveNetworkMetered)
    // Tauri's app_data_dir on Android (vaults.json, install_id).
    val code = runCycle(applicationContext.dataDir.absolutePath)
    Log.i("Notium", "BACKGROUND_SYNC result=$code")
    return if (code == 0) Result.success() else Result.retry()
  }

  companion object {
    init {
      System.loadLibrary("notium_lib")
    }

    @JvmStatic external fun runCycle(appDataDir: String): Int

    /** Tells Rust whether the network is metered (for "attachments only on Wi-Fi"). */
    @JvmStatic external fun setMetered(metered: Boolean)

    private fun connectivity(context: Context) =
      context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

    private var watching = false

    /** Keeps Rust's metered flag current while the app runs. */
    @Synchronized fun watchNetwork(context: Context) {
      if (watching) return
      watching = true
      val cm = connectivity(context)
      setMetered(cm.isActiveNetworkMetered)
      cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
          setMetered(!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED))
        }
      })
    }

    /** Every 30 min (in the last 15), with a network. KEEP: rescheduling on each launch is a no-op. */
    fun schedule(context: Context) {
      val request = PeriodicWorkRequestBuilder<SyncWorker>(30, TimeUnit.MINUTES, 15, TimeUnit.MINUTES)
        .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
        .build()
      WorkManager.getInstance(context)
        .enqueueUniquePeriodicWork("notium-sync", ExistingPeriodicWorkPolicy.KEEP, request)
    }
  }
}

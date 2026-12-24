package com.giosho.uniplayer.ytdlp

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import androidx.media3.exoplayer.ExoPlayer
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.sharedobjects.SharedRef
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import java.io.File
import java.util.concurrent.locks.ReentrantReadWriteLock
import kotlin.concurrent.read
import kotlin.concurrent.write

/** Search, play and save online music with yt-dlp, the same way the desktop UniPlayer does. */
class YtdlpModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("UniPlayer is not ready yet")
  private val cacheDir get() = File(context.cacheDir, "online")
  private var ready = false
  // yt-dlp takes seconds to minutes. On Expo's own queue, which all modules share, that held up every search and
  // download in the app, so it gets its own; still one at a time, because two at once slow the phone down.
  private val ytdlpQueue = CoroutineScope(Dispatchers.IO.limitedParallelism(1) + SupervisorJob())
  private val updating = ReentrantReadWriteLock() // yt-dlp must not run while its files are replaced

  override fun definition() = ModuleDefinition {
    Name("Ytdlp")

    // Keeps the error when the app crashes, so it can be shown the next time it opens (src/crash.ts).
    OnCreate {
      val file = File(context.filesDir, "crash.txt")
      val before = Thread.getDefaultUncaughtExceptionHandler()
      Thread.setDefaultUncaughtExceptionHandler { thread, error ->
        try {
          file.writeText("Android ${Build.VERSION.RELEASE}, ${Build.MANUFACTURER} ${Build.MODEL}\n${error.stackTraceToString()}")
        } catch (_: Throwable) {
          // nothing more can be done in an app that is crashing
        }
        before?.uncaughtException(thread, error)
      }
    }

    // Installs a downloaded update through Android's installer session. Android then may skip its "Install?" window
    // (allowed when this app installed the version before); otherwise the window opens. Android only accepts an APK
    // signed with this app's key.
    AsyncFunction("installUpdate") { uri: String ->
      val apk = File(Uri.parse(uri).path!!)
      val installer = context.packageManager.packageInstaller
      val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
        setAppPackageName(context.packageName)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
      }
      val id = installer.createSession(params)
      installer.openSession(id).use { session ->
        session.openWrite("update.apk", 0, apk.length()).use { out ->
          apk.inputStream().use { it.copyTo(out) }
          session.fsync(out)
        }
        val action = "${context.packageName}.UPDATE_STATUS"
        ContextCompat.registerReceiver(context, object : BroadcastReceiver() {
          override fun onReceive(c: Context, i: Intent) {
            if (i.getIntExtra(PackageInstaller.EXTRA_STATUS, -1) == PackageInstaller.STATUS_PENDING_USER_ACTION) {
              IntentCompat.getParcelableExtra(i, Intent.EXTRA_INTENT, Intent::class.java)?.let { c.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            } else {
              c.unregisterReceiver(this) // done, or failed: the app shows the update again next time
            }
          }
        }, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
        val status = PendingIntent.getBroadcast(context, id, Intent(action).setPackage(context.packageName), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
        session.commit(status.intentSender)
      }
    }

    // React Native's own Share only takes text. The clip gives the chosen app (and the sheet's preview) the right to read the file.
    Function("shareFile") { uri: String, type: String ->
      val file = Uri.parse(uri)
      val send = Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, file).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      send.clipData = ClipData.newRawUri(null, file)
      context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    // The song's picture for a story (Story.kt); `out` is a file:// address in the app's cache.
    AsyncFunction("makeStory") { out: String, cover: String?, tint: String, title: String, artist: String ->
      writeStory(context, File(Uri.parse(out).path!!), cover, tint, title, artist)
    }

    // The same for your year in music.
    AsyncFunction("makeRecap") { out: String, title: String, minutes: String, about: String, lists: List<List<String>> ->
      writeRecap(context, File(Uri.parse(out).path!!), title, minutes, about, lists)
    }

    // expo-audio's playlist has no call for these three; they work on the same player, on the main thread like its own.
    // Adds a YouTube link (see StreamSource.kt).
    Function("addStream") { player: SharedRef<ExoPlayer>, url: String, headers: Map<String, String> ->
      onMain { player.ref.addMediaSource(streamSource(context, url, headers)) }
    }

    // The playlist's own remove() fails on a song added with addStream.
    Function("removeAt") { player: SharedRef<ExoPlayer>, index: Int ->
      onMain { player.ref.removeMediaItem(index) }
    }

    // After an error the player ignores play() until it is prepared again. Does nothing while the player is fine.
    Function("prepare") { player: SharedRef<ExoPlayer> ->
      onMain { player.ref.prepare() }
    }

    // Called when the app opens, so the first search does not wait for yt-dlp to unpack.
    AsyncFunction("warmUp") { init() }.runOnQueue(ytdlpQueue)

    AsyncFunction("search") { query: String ->
      run(YoutubeDLRequest("ytsearch10:$query").addOption("--flat-playlist").addOption("-J").addOption("--no-warnings"))
    }.runOnQueue(ytdlpQueue)

    // Returns the direct audio URL and the headers to fetch it with, without downloading, so a song can
    // stream and start at once (like the desktop app). The app plays it through its own player, which holds
    // a media session on lock — unlike a web player. The client choice is explained in play().
    AsyncFunction("streamInfo") { url: String ->
      val out = run(
        YoutubeDLRequest(url).addOption("--no-playlist").addOption("--no-warnings")
          .addOption("--extractor-args", "youtube:player_client=visionos,default")
          .addOption("-f", "bestaudio[ext=m4a]/bestaudio/best")
          .addOption("-j") // print the chosen format's info as JSON; do not download
      )
      val line = out.trim().lines().lastOrNull { it.trimStart().startsWith("{") } ?: out.trim()
      val info = JSONObject(line)
      val fmt = info.optJSONArray("requested_downloads")?.optJSONObject(0) ?: info
      JSONObject()
        .put("url", fmt.getString("url"))
        .put("headers", fmt.optJSONObject("http_headers") ?: info.optJSONObject("http_headers") ?: JSONObject())
        .toString()
    }.runOnQueue(ytdlpQueue)

    // Downloads the audio to a cache and returns the file path (used by save; kept as a fallback for streaming).
    AsyncFunction("play") { url: String, id: String ->
      findCached(id)?.let { return@AsyncFunction it.path }
      cacheDir.mkdirs()
      run(
        YoutubeDLRequest(url).addOption("--no-playlist").addOption("--no-warnings")
          // shortcut: visionos is yt-dlp's own pick on a device with no JS engine (no JS player, no anti-bot
          // token); ios now needs a token. `default` stays as a fallback. YouTube retires clients every few
          // months — check _DEFAULT_JSLESS_CLIENTS in yt-dlp's youtube/_video.py when songs stop loading.
          .addOption("--extractor-args", "youtube:player_client=visionos,default")
          .addOption("-f", "bestaudio[ext=m4a]/bestaudio/best")
          .addOption("-N", "4") // download fragments in parallel
          .addOption("-o", File(cacheDir, "%(id)s.%(ext)s").path)
      )
      findCached(id)?.path ?: throw IllegalStateException("yt-dlp did not save the song")
    }.runOnQueue(ytdlpQueue)

    // Saves an MP3 in Download/UniPlayer, which then shows up as the "UniPlayer" folder in the library.
    // `name`: the file's name, for a song whose video title lacks the artist (YouTube Music's); "" for the video's title.
    AsyncFunction("save") { url: String, name: String ->
      val folder = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "UniPlayer")
      folder.mkdirs()
      val path = run(
        YoutubeDLRequest(url).addOption("--no-playlist").addOption("--no-warnings")
          .addOption("--extractor-args", "youtube:player_client=visionos,default") // full-speed audio (see play)
          .addOption("-x").addOption("--audio-format", "mp3").addOption("--audio-quality", "0")
          .addOption("--embed-metadata")
          .addOption("-o", File(folder, name.replace(Regex("[\\\\/:*?\"<>|]"), "").replace("%", "%%").ifBlank { "%(title)s" } + ".%(ext)s").path)
          .addOption("--print", "after_move:filepath")
      ).trim().lines().last()
      MediaScannerConnection.scanFile(context, arrayOf(path), null, null)
      path
    }.runOnQueue(ytdlpQueue)
  }

  private fun onMain(block: () -> Unit) = runBlocking(appContext.mainQueue.coroutineContext) { block() }

  @Synchronized
  private fun init() {
    if (ready) return
    YoutubeDL.getInstance().init(context)
    FFmpeg.getInstance().init(context)
    // No yt-dlp update here: it would hold the write lock and make the first song wait on a GitHub download
    // every launch. Like the desktop app, run() updates only when a call fails (sites changed).
    val weekAgo = System.currentTimeMillis() - 7L * 24 * 60 * 60 * 1000
    cacheDir.listFiles()?.filter { it.lastModified() < weekAgo }?.forEach { it.delete() }
    ready = true
  }

  private fun run(request: YoutubeDLRequest): String {
    init()
    try {
      return updating.read { YoutubeDL.getInstance().execute(request, null, false, null).out }
    } catch (first: Throwable) {
      // Sites change often: update yt-dlp once and retry, the way the desktop app does. Updating here
      // (on failure) instead of on every launch is why a normal song now starts without a GitHub wait.
      val updated = try {
        updating.write { YoutubeDL.getInstance().updateYoutubeDL(context, YoutubeDL.UpdateChannel.NIGHTLY) }
        true
      } catch (_: Throwable) {
        false // offline or GitHub unreachable
      }
      if (updated) {
        try {
          return updating.read { YoutubeDL.getInstance().execute(request, null, false, null).out }
        } catch (_: Throwable) {
          // the retry failed too; report the original error below
        }
      }
      // Expo only shows the outer error; list every cause so the real one reaches the screen.
      val root = generateSequence(first) { it.cause }.last()
      throw IllegalStateException(
        generateSequence(first) { it.cause }.joinToString("\n← ") { "${it.javaClass.name}: ${it.message}" } +
          root.stackTrace.take(4).joinToString("") { "\n  at $it" }
      )
    }
  }

  private fun findCached(id: String) =
    cacheDir.listFiles()?.firstOrNull { it.name.startsWith("$id.") && !it.name.endsWith(".part") }
}

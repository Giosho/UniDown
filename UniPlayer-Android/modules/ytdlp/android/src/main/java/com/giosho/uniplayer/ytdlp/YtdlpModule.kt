package com.giosho.uniplayer.ytdlp

import android.content.Context
import android.media.MediaScannerConnection
import android.os.Environment
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.concurrent.locks.ReentrantReadWriteLock
import kotlin.concurrent.read
import kotlin.concurrent.thread
import kotlin.concurrent.write

/** Search, play and save online music with yt-dlp, the same way the desktop UniPlayer does. */
class YtdlpModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("UniPlayer is not ready yet")
  private val cacheDir get() = File(context.cacheDir, "online")
  private var ready = false
  private val updating = ReentrantReadWriteLock() // yt-dlp must not run while its files are replaced

  override fun definition() = ModuleDefinition {
    Name("Ytdlp")

    // Called when the app opens, so the first search does not wait for yt-dlp to unpack.
    AsyncFunction("warmUp") { init() }

    AsyncFunction("search") { query: String ->
      run(YoutubeDLRequest("ytsearch10:$query").addOption("--flat-playlist").addOption("-J").addOption("--no-warnings"))
    }

    // Downloads the audio to a cache and returns the file path; streaming links from sites often stop working.
    AsyncFunction("play") { url: String, id: String ->
      findCached(id)?.let { return@AsyncFunction it.path }
      cacheDir.mkdirs()
      run(
        YoutubeDLRequest(url).addOption("--no-playlist").addOption("--no-warnings")
          .addOption("-f", "bestaudio[ext=m4a]/bestaudio")
          .addOption("-o", File(cacheDir, "%(id)s.%(ext)s").path)
      )
      findCached(id)?.path ?: throw IllegalStateException("yt-dlp did not save the song")
    }

    // Saves an MP3 in Download/UniPlayer, which then shows up as the "UniPlayer" folder in the library.
    AsyncFunction("save") { url: String ->
      val folder = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "UniPlayer")
      folder.mkdirs()
      val path = run(
        YoutubeDLRequest(url).addOption("--no-playlist").addOption("--no-warnings")
          .addOption("-x").addOption("--audio-format", "mp3").addOption("--audio-quality", "0")
          .addOption("--embed-metadata")
          .addOption("-o", File(folder, "%(title)s.%(ext)s").path)
          .addOption("--print", "after_move:filepath")
      ).trim().lines().last()
      MediaScannerConnection.scanFile(context, arrayOf(path), null, null)
      path
    }
  }

  @Synchronized
  private fun init() {
    if (ready) return
    YoutubeDL.getInstance().init(context)
    FFmpeg.getInstance().init(context)
    // The yt-dlp inside the library is months old and sites change often; the desktop app also uses nightly.
    // Updated in the background so searching does not wait for GitHub.
    val ctx = context
    thread {
      updating.write {
        try {
          YoutubeDL.getInstance().updateYoutubeDL(ctx, YoutubeDL.UpdateChannel.NIGHTLY)
        } catch (_: Exception) {
          // Offline or GitHub unreachable: keep the current yt-dlp.
        }
      }
    }
    val weekAgo = System.currentTimeMillis() - 7L * 24 * 60 * 60 * 1000
    cacheDir.listFiles()?.filter { it.lastModified() < weekAgo }?.forEach { it.delete() }
    ready = true
  }

  private fun run(request: YoutubeDLRequest): String =
    try {
      init()
      updating.read { YoutubeDL.getInstance().execute(request, null, false, null).out }
    } catch (t: Throwable) {
      // Expo only shows the outer error; list every cause so the real one reaches the screen.
      val root = generateSequence(t) { it.cause }.last()
      throw IllegalStateException(
        generateSequence(t) { it.cause }.joinToString("\n← ") { "${it.javaClass.name}: ${it.message}" } +
          root.stackTrace.take(4).joinToString("") { "\n  at $it" }
      )
    }

  private fun findCached(id: String) =
    cacheDir.listFiles()?.firstOrNull { it.name.startsWith("$id.") && !it.name.endsWith(".part") }
}

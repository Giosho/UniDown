package com.giosho.uniplayer.ytdlp

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.net.Uri
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import java.io.File
import java.net.URL

/** A 1080×1920 picture of the song for an Instagram or TikTok story: its cover, name and artist on the cover's colour. */
fun writeStory(context: Context, out: File, cover: String?, tint: String, title: String, artist: String) {
  val w = 1080f
  val h = 1920f
  val art = cover?.let { loadPicture(context, it) }
  val base = art?.let { Bitmap.createScaledBitmap(it, 1, 1, true).getPixel(0, 0) } ?: Color.parseColor(tint)
  val story = Bitmap.createBitmap(w.toInt(), h.toInt(), Bitmap.Config.ARGB_8888)
  val c = Canvas(story)
  c.drawRect(0f, 0f, w, h, Paint().apply { shader = LinearGradient(0f, 0f, 0f, h, dim(base), Color.parseColor("#0D0D0F"), Shader.TileMode.CLAMP) })

  // The cover, a rounded square
  val box = RectF(120f, 330f, 960f, 1170f)
  c.save()
  c.clipPath(Path().apply { addRoundRect(box, 40f, 40f, Path.Direction.CW) })
  if (art != null) {
    // YouTube's pictures are 4:3 with black bars above and below a 16:9 video: take the middle square of the video
    val side = minOf(art.height, if (cover?.contains("ytimg") == true) art.width * 9 / 16 else art.width)
    val from = Rect((art.width - side) / 2, (art.height - side) / 2, (art.width + side) / 2, (art.height + side) / 2)
    c.drawBitmap(art, from, box, Paint(Paint.FILTER_BITMAP_FLAG))
  } else {
    c.drawColor(Color.parseColor(tint))
    val letter = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 380f; typeface = Typeface.DEFAULT_BOLD; textAlign = Paint.Align.CENTER }
    c.drawText((title.trim().firstOrNull() ?: '♪').uppercase(), box.centerX(), box.centerY() - (letter.ascent() + letter.descent()) / 2, letter)
  }
  c.restore()

  var y = 1250f
  y += drawLines(c, title, 70f, Color.WHITE, true, 2, y) + 24f
  if (artist.isNotBlank()) drawLines(c, artist, 48f, GREY, false, 1, y)

  drawLabel(c, "♪  Listening on UniPlayer")
  save(story, out)
}

/** A 1080×1920 picture of your year in music. `lists` are up to two columns, each its heading and then its rows.
 *  Instagram and TikTok cover the top and bottom of a story with their own buttons, so nothing important is there. */
fun writeRecap(context: Context, out: File, title: String, minutes: String, about: String, lists: List<List<String>>) {
  val story = Bitmap.createBitmap(1080, 1920, Bitmap.Config.ARGB_8888)
  val c = Canvas(story)
  c.drawRect(0f, 0f, 1080f, 1920f, Paint().apply { shader = LinearGradient(0f, 0f, 0f, 1920f, Color.parseColor("#33266B"), Color.parseColor("#0D0D0F"), Shader.TileMode.CLAMP) })

  drawLines(c, title, 52f, Color.WHITE, true, 1, 230f)
  val logo = BitmapFactory.decodeResource(context.resources, R.drawable.story_logo)
  c.drawBitmap(logo, null, RectF(330f, 310f, 750f, 730f), Paint(Paint.FILTER_BITMAP_FLAG))
  drawLines(c, minutes, 190f, Color.WHITE, true, 1, 720f)
  drawLines(c, "minutes of music", 52f, Color.WHITE, true, 1, 945f)
  drawLines(c, about, 40f, GREY, false, 1, 1020f)

  val wide = if (lists.size > 1) 430 else 900
  lists.forEachIndexed { i, list ->
    val left = 90f + i * 470f
    list.forEachIndexed { row, text ->
      val top = if (row == 0) 1130f else 1125f + row * 78f
      if (row == 0) drawLines(c, text, 38f, Color.parseColor("#A997FF"), true, 1, top, left, wide, Layout.Alignment.ALIGN_NORMAL)
      else drawLines(c, "$row  $text", 42f, Color.WHITE, false, 1, top, left, wide, Layout.Alignment.ALIGN_NORMAL)
    }
  }

  drawLabel(c, "♪  UniPlayer")
  save(story, out)
}

private val GREY = Color.parseColor("#C9C9D6")

/** The app's name at the bottom, on its colour. */
private fun drawLabel(c: Canvas, text: String) {
  val label = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 42f; typeface = Typeface.DEFAULT_BOLD; textAlign = Paint.Align.CENTER }
  val half = label.measureText(text) / 2 + 48f
  c.drawRoundRect(RectF(540f - half, 1660f, 540f + half, 1760f), 50f, 50f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#7C5CFF") })
  c.drawText(text, 540f, 1710f - (label.ascent() + label.descent()) / 2, label)
}

private fun save(story: Bitmap, out: File) {
  out.parentFile?.mkdirs()
  out.outputStream().use { story.compress(Bitmap.CompressFormat.PNG, 100, it) }
}

/** Text, centred unless told otherwise, cut with … after `lines` lines; returns its height. */
private fun drawLines(
  c: Canvas, text: String, size: Float, colour: Int, bold: Boolean, lines: Int, top: Float,
  left: Float = 90f, wide: Int = 900, align: Layout.Alignment = Layout.Alignment.ALIGN_CENTER,
): Float {
  val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = colour; textSize = size; if (bold) typeface = Typeface.DEFAULT_BOLD }
  val layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, wide)
    .setAlignment(align).setMaxLines(lines).setEllipsize(TextUtils.TruncateAt.END).build()
  c.save()
  c.translate(left, top)
  layout.draw(c)
  c.restore()
  return layout.height.toFloat()
}

/** The cover's colour, darker, so white text on it stays easy to read. */
private fun dim(colour: Int): Int =
  Color.rgb((Color.red(colour) * 0.55f).toInt(), (Color.green(colour) * 0.55f).toInt(), (Color.blue(colour) * 0.55f).toInt())

/** A picture from the web or the phone; null if it can't be had (offline, say): the story then has no cover. */
private fun loadPicture(context: Context, uri: String): Bitmap? = runCatching {
  val stream = if (uri.startsWith("http")) URL(uri).openStream() else context.contentResolver.openInputStream(Uri.parse(uri))
  stream?.use { BitmapFactory.decodeStream(it) }
}.getOrNull()

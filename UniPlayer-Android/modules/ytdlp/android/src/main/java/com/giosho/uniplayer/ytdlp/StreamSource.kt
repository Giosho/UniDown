package com.giosho.uniplayer.ytdlp

import android.content.Context
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MediaSource

/** A YouTube audio link as something Android's player can play, reconnect to and jump around in. */
internal fun streamSource(context: Context, url: String, headers: Map<String, String>): MediaSource =
  DefaultMediaSourceFactory(context)
    .setDataSourceFactory(
      ResolvingDataSource.Factory(DefaultHttpDataSource.Factory().setDefaultRequestProperties(headers), ::askForPart)
    )
    .createMediaSource(MediaItem.fromUri(url))

/**
 * YouTube answers 403 to the Range header the player sends when it reconnects or jumps, which ended the song for good.
 * It does take the wanted part as the link's own "range" parameter ("clen" is the file size), as the desktop app does.
 */
internal fun askForPart(spec: DataSpec): DataSpec {
  val size = spec.uri.getQueryParameter("clen")?.toLongOrNull() ?: return spec
  if (spec.position >= size) return spec
  val end = if (spec.length == C.LENGTH_UNSET.toLong()) size else minOf(size, spec.position + spec.length)
  return spec.buildUpon()
    .setUri(spec.uri.buildUpon().appendQueryParameter("range", "${spec.position}-${end - 1}").build())
    .setPosition(0)
    .setLength(C.LENGTH_UNSET.toLong())
    .build()
}

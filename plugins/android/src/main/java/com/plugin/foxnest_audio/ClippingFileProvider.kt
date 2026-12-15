package com.plugin.foxnest_audio

import androidx.core.content.FileProvider

/**
 * Dedicated FileProvider for sharing saved clipping attachments with external
 * apps. It uses its own class name so the manifest merger does not treat it as
 * a duplicate of the host app's androidx.core.content.FileProvider.
 */
class ClippingFileProvider : FileProvider()

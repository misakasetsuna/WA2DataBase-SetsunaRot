package com.yukisai.app

import android.app.Application
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.decode.VideoFrameDecoder
import coil.disk.DiskCache
import com.yukisai.app.data.DiaryRepository
import com.yukisai.app.data.LocalCacheStore
import com.yukisai.app.data.NetworkClient
import com.yukisai.app.data.SettingsRepository
import com.yukisai.app.data.SyncRepository

class YukisaiApp : Application(), ImageLoaderFactory {

    lateinit var localCacheStore: LocalCacheStore
        private set
    lateinit var settingsRepository: SettingsRepository
        private set
    lateinit var networkClient: NetworkClient
        private set
    lateinit var diaryRepository: DiaryRepository
        private set
    lateinit var syncRepository: SyncRepository
        private set

    override fun onCreate() {
        super.onCreate()
        localCacheStore = LocalCacheStore(this)
        settingsRepository = SettingsRepository(this) {
            localCacheStore.clearAll()
        }
        networkClient = NetworkClient(settingsRepository)
        diaryRepository = DiaryRepository(this, settingsRepository)
        syncRepository = SyncRepository(diaryRepository, networkClient)
    }

    override fun newImageLoader(): ImageLoader {
        return ImageLoader.Builder(this)
            .okHttpClient { networkClient.createCoilOkHttpClient() }
            .diskCache {
                DiskCache.Builder()
                    .directory(cacheDir.resolve("yukisai_image_cache"))
                    .maxSizeBytes(100L * 1024L * 1024L)
                    .build()
            }
            .components {
                add(VideoFrameDecoder.Factory())
            }
            .crossfade(true)
            .build()
    }
}

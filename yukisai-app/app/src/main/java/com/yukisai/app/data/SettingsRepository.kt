package com.yukisai.app.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.floatPreferencesKey
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.yukisai.app.ui.theme.ThemeMode
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

private val Context.yukisaiDataStore: DataStore<Preferences> by preferencesDataStore(
    name = "yukisai_settings",
)

data class AppSettings(
    val serverUrl: String = DEFAULT_SERVER_URL,
    val authToken: String = "",
    val certFingerprintSha256: String = "",
    val trustSelfSigned: Boolean = true,
    val themeMode: ThemeMode = ThemeMode.SYSTEM,
    val diaryFontSizeSp: Float = 15f,
    val biometricEnabled: Boolean = false,
    val relockTimeoutMinutes: Int = 3, // 0 = 关闭后台重锁；1/3/5/15 分钟
    val diaryRootPath: String = DEFAULT_DIARY_ROOT,
    val onboardingDismissed: Boolean = false,
) {
    val isServerConfigured: Boolean
        get() = serverUrl.trim().startsWith("http") && authToken.trim().isNotEmpty()

    companion object {
        const val DEFAULT_SERVER_URL = "https://example.com:33181"
        const val DEFAULT_DIARY_ROOT = "/storage/emulated/0/Documents/YukisaiDiary"
    }
}

class SettingsRepository(
    private val context: Context,
    private val onServerUrlChanged: () -> Unit = {},
) {

    private object Keys {
        val SERVER_URL = stringPreferencesKey("server_url")
        val AUTH_TOKEN = stringPreferencesKey("auth_token")
        val CERT_FINGERPRINT = stringPreferencesKey("cert_fingerprint_sha256")
        val TRUST_SELF_SIGNED = booleanPreferencesKey("trust_self_signed")
        val THEME_MODE = stringPreferencesKey("theme_mode")
        val DIARY_FONT_SIZE_SP = floatPreferencesKey("diary_font_size_sp")
        val BIOMETRIC_ENABLED = booleanPreferencesKey("biometric_enabled")
        val RELOCK_TIMEOUT_MINUTES = intPreferencesKey("relock_timeout_minutes")
        val DIARY_ROOT_PATH = stringPreferencesKey("diary_root_path")
        val ONBOARDING_DISMISSED = booleanPreferencesKey("onboarding_dismissed")
    }

    val settingsFlow: Flow<AppSettings> = context.yukisaiDataStore.data.map { prefs ->
        AppSettings(
            serverUrl = prefs[Keys.SERVER_URL] ?: AppSettings.DEFAULT_SERVER_URL,
            authToken = prefs[Keys.AUTH_TOKEN] ?: "",
            certFingerprintSha256 = prefs[Keys.CERT_FINGERPRINT] ?: "",
            trustSelfSigned = prefs[Keys.TRUST_SELF_SIGNED] ?: true,
            themeMode = ThemeMode.fromKey(prefs[Keys.THEME_MODE]),
            diaryFontSizeSp = (prefs[Keys.DIARY_FONT_SIZE_SP] ?: 15f).coerceIn(13f, 22f),
            biometricEnabled = prefs[Keys.BIOMETRIC_ENABLED] ?: false,
            relockTimeoutMinutes = prefs[Keys.RELOCK_TIMEOUT_MINUTES] ?: 3,
            diaryRootPath = prefs[Keys.DIARY_ROOT_PATH] ?: AppSettings.DEFAULT_DIARY_ROOT,
            onboardingDismissed = prefs[Keys.ONBOARDING_DISMISSED] ?: false,
        )
    }

    suspend fun getCurrent(): AppSettings = settingsFlow.first()

    suspend fun updateServerConfig(
        serverUrl: String,
        authToken: String,
        trustSelfSigned: Boolean,
        certFingerprintSha256: String? = null,
    ) {
        val normalizedNewUrl = serverUrl.trim().trimEnd('/')
        var urlChanged = false
        context.yukisaiDataStore.edit { prefs ->
            val oldUrl = (prefs[Keys.SERVER_URL] ?: AppSettings.DEFAULT_SERVER_URL).trim().trimEnd('/')
            if (!oldUrl.equals(normalizedNewUrl, ignoreCase = true)) {
                urlChanged = true
            }
            prefs[Keys.SERVER_URL] = normalizedNewUrl
            prefs[Keys.AUTH_TOKEN] = authToken.trim()
            prefs[Keys.TRUST_SELF_SIGNED] = trustSelfSigned
            if (certFingerprintSha256 != null) {
                prefs[Keys.CERT_FINGERPRINT] = certFingerprintSha256.trim().uppercase()
            }
            prefs[Keys.ONBOARDING_DISMISSED] = true
        }
        if (urlChanged) {
            onServerUrlChanged()
        }
    }

    suspend fun saveCertFingerprint(sha256: String) {
        context.yukisaiDataStore.edit { prefs ->
            prefs[Keys.CERT_FINGERPRINT] = sha256.trim().uppercase()
        }
    }

    suspend fun setThemeMode(mode: ThemeMode) {
        context.yukisaiDataStore.edit { prefs ->
            prefs[Keys.THEME_MODE] = mode.key
        }
    }

    suspend fun setDiaryFontSizeSp(sp: Float) {
        context.yukisaiDataStore.edit { prefs ->
            prefs[Keys.DIARY_FONT_SIZE_SP] = sp.coerceIn(13f, 22f)
        }
    }

    suspend fun setBiometricEnabled(enabled: Boolean) {
        context.yukisaiDataStore.edit { prefs ->
            prefs[Keys.BIOMETRIC_ENABLED] = enabled
        }
    }

    suspend fun setRelockTimeoutMinutes(minutes: Int) {
        context.yukisaiDataStore.edit { prefs ->
            prefs[Keys.RELOCK_TIMEOUT_MINUTES] = minutes.coerceAtLeast(0)
        }
    }

    suspend fun setDiaryRootPath(path: String) {
        context.yukisaiDataStore.edit { prefs ->
            prefs[Keys.DIARY_ROOT_PATH] = path.trim().ifEmpty { AppSettings.DEFAULT_DIARY_ROOT }
        }
    }

    suspend fun dismissOnboarding() {
        context.yukisaiDataStore.edit { prefs ->
            prefs[Keys.ONBOARDING_DISMISSED] = true
        }
    }
}

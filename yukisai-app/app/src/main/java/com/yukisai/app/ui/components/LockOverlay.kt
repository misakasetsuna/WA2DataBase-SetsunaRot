package com.yukisai.app.ui.components

import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Fingerprint
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.yukisai.app.R
import com.yukisai.app.ui.theme.YukisaiTheme

@Composable
fun LockOverlay(
    onUnlocked: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    val context = LocalContext.current
    val activity = context as? FragmentActivity
    var statusText by remember { mutableStateOf("验证指纹、面容或锁屏密码以进入") }

    fun launchBiometricPrompt() {
        if (activity == null) {
            onUnlocked()
            return
        }
        val authenticators = BiometricManager.Authenticators.BIOMETRIC_STRONG or
            BiometricManager.Authenticators.BIOMETRIC_WEAK or
            BiometricManager.Authenticators.DEVICE_CREDENTIAL

        val canAuth = BiometricManager.from(activity).canAuthenticate(authenticators)
        if (canAuth != BiometricManager.BIOMETRIC_SUCCESS) {
            statusText = "当前设备未设置生物识别或锁屏密码，已自动放行"
            onUnlocked()
            return
        }

        val executor = ContextCompat.getMainExecutor(activity)
        val prompt = BiometricPrompt(
            activity,
            executor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    onUnlocked()
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    statusText = errString.toString().ifBlank { "验证已取消，请点击指纹按钮重试" }
                }

                override fun onAuthenticationFailed() {
                    statusText = "未能识别，请再试一次"
                }
            },
        )
        val promptInfo = BiometricPrompt.PromptInfo.Builder()
            .setTitle("解锁 Yukisai")
            .setSubtitle("保护你的私人明文日记与雪菜小记")
            .setAllowedAuthenticators(authenticators)
            .build()
        prompt.authenticate(promptInfo)
    }

    LaunchedEffect(Unit) {
        launchBiometricPrompt()
    }

    val bgBrush = if (colors.isDark) {
        Brush.verticalGradient(
            listOf(Color(0xFF152033), Color(0xFF0E141D), Color(0xFF0D1118)),
        )
    } else {
        Brush.verticalGradient(
            listOf(Color(0xFFE3ECF6), Color(0xFFF4F7FB), Color(0xFFFFFFFF)),
        )
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(bgBrush)
            .padding(horizontal = 28.dp, vertical = 72.dp),
    ) {
        Column(
            modifier = Modifier.fillMaxSize(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Spacer(modifier = Modifier.height(24.dp))
                Image(
                    painter = painterResource(id = R.drawable.ic_yukisai_brand),
                    contentDescription = "Yukisai",
                    modifier = Modifier
                        .size(72.dp)
                        .clip(RoundedCornerShape(20.dp))
                        .border(1.dp, colors.border, RoundedCornerShape(20.dp)),
                )
                Spacer(modifier = Modifier.height(16.dp))
                Text(
                    text = "Yukisai",
                    fontSize = 24.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.text,
                    letterSpacing = 0.5.sp,
                )
                Spacer(modifier = Modifier.height(6.dp))
                Text(
                    text = "初雪静谧 · 私人明文日记",
                    fontSize = 13.sp,
                    color = colors.textSub,
                )
            }

            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Box(
                    modifier = Modifier
                        .size(82.dp)
                        .clip(CircleShape)
                        .background(colors.primaryContainer)
                        .border(2.dp, colors.primary, CircleShape)
                        .clickable { launchBiometricPrompt() },
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Fingerprint,
                        contentDescription = "指纹解锁",
                        tint = colors.primary,
                        modifier = Modifier.size(40.dp),
                    )
                }
                Spacer(modifier = Modifier.height(16.dp))
                Text(
                    text = statusText,
                    fontSize = 12.5.sp,
                    color = colors.textSub,
                )
                Spacer(modifier = Modifier.height(8.dp))
                TextButton(onClick = { launchBiometricPrompt() }) {
                    Text(
                        text = "点击重新验证",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.primary,
                    )
                }
            }
        }
    }
}

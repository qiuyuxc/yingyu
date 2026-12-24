package io.github.qiuyuxc.yingyu

import android.annotation.SuppressLint
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import org.json.JSONObject

internal fun JSONObject.requiresCaptcha(action: String): Boolean {
    val actions = optJSONObject("captcha")?.optJSONArray("actions") ?: return false
    return (0 until actions.length()).any { actions.optString(it) == action }
}

// The site renders its own challenge. Credentials and session tokens stay in the native client.
@SuppressLint("SetJavaScriptEnabled")
@Composable internal fun CaptchaDialog(base: String, action: String, onDismiss: () -> Unit, onProof: (Any) -> Unit) {
    val complete by rememberUpdatedState(onProof)
    val target = "$base/captcha?action=$action"
    Dialog(onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(Modifier.fillMaxWidth(.96f)) {
            AndroidView(
                modifier = Modifier.fillMaxWidth().fillMaxHeight(.78f),
                factory = { context ->
                    WebView(context).apply {
                        settings.allowFileAccess = false
                        settings.allowContentAccess = false
                        settings.domStorageEnabled = true
                        settings.javaScriptEnabled = true
                        webViewClient = object : WebViewClient() {
                            private var delivered = false

                            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                                if (!request.isForMainFrame) return false
                                val uri = request.url
                                if (uri.toString() == target) return false
                                if (!delivered && view.url == target && uri.scheme == "yingyu-verify" && uri.host == "complete") {
                                    val data = runCatching { JSONObject(uri.fragment.orEmpty()) }.getOrNull()
                                    val proof = data?.opt("proof")
                                    if (data?.optString("action") == action && (proof is String || proof is JSONObject)) {
                                        delivered = true
                                        complete(proof)
                                    }
                                }
                                return true
                            }
                        }
                        loadUrl(target)
                    }
                },
                onRelease = { it.stopLoading(); it.destroy() },
            )
            Action("取消验证", Modifier.fillMaxWidth(), onClick = onDismiss)
        }
    }
}

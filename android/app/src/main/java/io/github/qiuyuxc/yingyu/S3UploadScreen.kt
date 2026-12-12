package io.github.qiuyuxc.yingyu

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import top.yukonga.miuix.kmp.basic.Text

@Composable fun S3UploadScreen(vm: MainViewModel) {
    val data = resource(vm, S3_UPLOAD_CREDENTIALS_PATH)
    val context = LocalContext.current
    var name by rememberSaveable { mutableStateOf("") }
    var configuration by remember { mutableStateOf<String?>(null) }
    var revoking by remember { mutableStateOf<JSONObject?>(null) }

    Page(vm, "S3 上传凭据", "用于 Twikoo 等客户端签名上传", actions = {
        IconAction("refresh", "刷新 S3 凭据", enabled = !vm.working && !data.loading) { vm.revision++ }
    }) {
        ResourceState(data, vm) { result ->
            val connection = result.getJSONObject("connection")
            val address = connection.getString("endpoint")
            val pathStyle = if (connection.getBoolean("forcePathStyle")) "开启" else "关闭"
            GlassCard(Modifier.fillMaxWidth()) {
                ConnectionEndpoint("S3 端点（Endpoint）", address) {
                    copy(context, address)
                    vm.message = "S3 端点已复制"
                }
                Hint("Region ${connection.getString("region")} · 路径式寻址$pathStyle")
            }
            GlassCard(Modifier.fillMaxWidth()) {
                Hint("图片默认公开，计入你的空间配额。")
                Field("凭据名称", name, { name = it.take(40) }, placeholder = "例如：博客评论", enabled = !vm.working)
                Action("创建 S3 凭据", primary = true, enabled = !vm.working && name.isNotBlank()) {
                    vm.work {
                        configuration = vm.api.createS3UploadConfig(name.trim())
                        name = ""
                    }
                }
            }
            val entries = result.getJSONArray("credentials").mapObjects { it }
            if (entries.isEmpty()) Hint("还没有 S3 上传凭据")
            entries.forEach { entry -> GlassCard(Modifier.fillMaxWidth()) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Glyph("key", Modifier.size(21.dp))
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(entry.getString("name"), fontSize = AppType.body, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Hint("Bucket · " + entry.getString("bucket"))
                        Hint("Access Key ID · " + entry.getString("accessKeyId"))
                    }
                    IconAction("trash", "撤销 S3 凭据 " + entry.getString("name"), enabled = !vm.working) { revoking = entry }
                }
            } }
        }
    }
    configuration?.let { value ->
        FormDialog("S3 上传凭据已创建", { configuration = null }, footer = {
            Action("复制配置", Modifier.weight(1f), primary = true) {
                copy(context, value, sensitive = true)
                vm.message = "S3 配置已复制"
            }
        }) {
            Hint("密钥仅展示一次。将配置填入 Twikoo 管理面板，S3_CDN_URL 留空即可。")
            SelectionContainer { Text(value, fontFamily = FontFamily.Monospace, fontSize = AppType.body, lineHeight = AppType.bodyLine) }
        }
    }
    revoking?.let { entry ->
        ConfirmDialog(vm, "撤销 S3 上传凭据？", "此凭据的签名请求将失效，已有公开图片链接仍可访问。", { revoking = null }) {
            vm.api.request("$S3_UPLOAD_CREDENTIALS_PATH/${query(entry.getString("bucket"))}", "DELETE")
            vm.message = "S3 上传凭据已撤销"
        }
    }
}

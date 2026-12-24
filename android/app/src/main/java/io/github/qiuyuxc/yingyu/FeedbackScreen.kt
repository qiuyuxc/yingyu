package io.github.qiuyuxc.yingyu

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import top.yukonga.miuix.kmp.basic.Text

private const val feedbackPath = "/api/account/feedback"

private fun JSONObject.feedbackStatus() = when (optString("status")) {
    "closed" -> "已关闭"
    "answered" -> "已回复"
    else -> "待回复"
}

@Composable fun FeedbackScreen(vm: MainViewModel) {
    val session = LocalSession.current ?: return
    var page by rememberSaveable { mutableIntStateOf(1) }
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    var creating by rememberSaveable { mutableStateOf(false) }
    var title by remember { mutableStateOf("") }
    var content by remember { mutableStateOf("") }
    var pending by remember { mutableStateOf<JSONObject?>(null) }
    val listing = selected == null && !creating
    fun back() {
        selected = null
        creating = false
        title = ""
        content = ""
    }
    BackHandler(!listing) { if (!vm.working) back() }

    fun send(body: JSONObject, proof: Any? = null) {
        val id = selected
        vm.work {
            if (proof == null && vm.api.publicRequest(session.baseUrl, "/api/mobile/v1/capabilities").requiresCaptcha("feedback")) {
                pending = body
                return@work
            }
            if (proof != null) body.put("captcha", proof)
            val path = if (id == null) feedbackPath else "$feedbackPath/$id/replies"
            val result = vm.api.request(path, "POST", body)
            if (id == null) page = 1
            selected = result.getJSONObject("thread").getString("id")
            vm.message = "反馈已发送"
            creating = false
            content = ""
            title = ""
        }
    }

    pending?.let { body ->
        CaptchaDialog(session.baseUrl, "feedback", { pending = null }) { proof ->
            pending = null
            send(body, proof)
        }
    }
    Page(vm, "问题反馈", actions = {
        if (listing) Action("新建反馈", compact = true, primary = true) { creating = true }
        else Action("返回列表", compact = true, enabled = !vm.working) { back() }
        if (!creating) IconAction("refresh", "刷新", enabled = !vm.working) { vm.refresh() }
    }) {
        if (listing) {
            ResourceState(resource(vm, "$feedbackPath?page=$page"), vm) { result ->
                val items = result.getJSONArray("items")
                if (items.length() == 0) Hint("遇到问题可以在这里联系站点管理员，查看回复和处理进度。")
                for (i in 0 until items.length()) {
                    val item = items.getJSONObject(i)
                    GlassCard(Modifier.fillMaxWidth(), onClick = { selected = item.getString("id") }) {
                        Text(item.getString("title"), fontSize = AppType.section, lineHeight = AppType.bodyLine)
                        Hint(item.feedbackStatus() + " · " + item.optString("updatedAt").take(10))
                    }
                }
                if (result.optInt("total") > 20) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Action("上一页", enabled = page > 1) { page-- }
                    Action("下一页", enabled = page * 20 < result.optInt("total")) { page++ }
                }
            }
        } else if (creating) {
            GlassCard(Modifier.fillMaxWidth()) {
                Field("问题标题", title, { title = it.take(100) }, enabled = !vm.working)
                Field("问题描述", content, { content = it.take(3000) }, multiline = true, enabled = !vm.working)
                Action("提交反馈", primary = true, enabled = !vm.working && title.isNotBlank() && content.isNotBlank()) {
                    send(jsonOf("title" to title, "content" to content))
                }
            }
        } else {
            ResourceState(resource(vm, "$feedbackPath/$selected"), vm) { result ->
                val thread = result.getJSONObject("thread")
                val messages = thread.getJSONArray("messages")
                Text(thread.getString("title"), fontSize = AppType.section, lineHeight = AppType.bodyLine)
                Hint(thread.feedbackStatus())
                for (i in 0 until messages.length()) {
                    val message = messages.getJSONObject(i)
                    GlassCard(Modifier.fillMaxWidth()) {
                        val author = if (message.getBoolean("staff")) "站点管理员" else "我"
                        Hint(author + " · " + message.optString("createdAt").take(10))
                        Text(message.getString("content"), fontSize = AppType.body, lineHeight = AppType.bodyLine)
                    }
                }
                if (thread.getString("status") != "closed") GlassCard(Modifier.fillMaxWidth()) {
                    Field("补充说明", content, { content = it.take(3000) }, multiline = true, enabled = !vm.working)
                    Action("发送补充", primary = true, enabled = !vm.working && content.isNotBlank()) {
                        send(jsonOf("content" to content, "lastMessageId" to messages.getJSONObject(messages.length() - 1).getLong("id")))
                    }
                }
            }
        }
    }
}

package com.ultron.phone

import org.json.JSONArray
import org.json.JSONObject

/**
 * 바탕화면 오브에서 화면을 벗어나지 않고 바로 문제를 풀거나 설명하는 "실시간 풀이"(v5)의
 * 순수 Kotlin 규칙 — 프롬프트, 주소 정리, 요청 본문(OpenAI 멀티모달), 응답 읽기, 한글 오류 안내.
 * Android 클래스에 기대지 않으므로 JVM 단위 테스트(LiveSolveTest.kt)로 그대로 검증한다.
 *
 * 구름(clover) 서버 규칙:
 *  - `화면 풀이` 문장에는 "문제"가 들어가 서버의 문제 풀이 모드(공식→대입→최종 답→함정)가 저절로 켜진다.
 *  - `화면 설명` 문장에는 문제/풀이/정답/계산해/구해 같은 말을 넣지 않는다(문제 풀이 모드로 바뀌지 않게).
 *  - 파일럿 안내 문구(Pilot mode, click #N, screen elements, JSON action)도 넣지 않는다.
 *  - 사진 1장은 data URL 전체 1,800,000자 이하만 받는다.
 */
object LiveSolve {
    const val MODE_SOLVE = "solve"
    const val MODE_EXPLAIN = "explain"

    const val PROMPT_SOLVE = "이 화면의 문제를 풀어 줘. 공식, 대입, 정답을 한국어로 쉽게 알려 줘."
    const val PROMPT_EXPLAIN = "이 화면 뭐야? 한국어로 쉽게 설명해 줘."

    /** 같은 화면으로 이어 물을 때 앞에 붙이는 한 줄. */
    const val FOLLOW_LEAD_SOLVE = "아까 본 같은 화면이야. 그 화면의 문제를 이어서 설명해 줘."
    const val FOLLOW_LEAD_EXPLAIN = "아까 본 같은 화면이야. 이어서 쉽게 알려 줘."

    const val DEFAULT_MODEL = "grum"
    const val DEFAULT_BASE = "https://si-character-server.seacat.workers.dev/v1"
    /** 구름 서버가 받는 화면 사진(data URL 전체) 최대 길이. */
    const val MAX_IMAGE_CHARS = 1_800_000

    /** 화면 설명 문장에 절대 넣으면 안 되는 말(서버 문제 풀이 모드 방아쇠). */
    val SOLVE_TRIGGERS = listOf("문제", "풀이", "정답", "계산해", "구해")
    /** 구름이 파일럿 지시로 오해하는 말들. */
    val PILOT_MARKERS = listOf("Pilot mode", "click #", "screen elements", "JSON action")

    data class Clover(val base: String, val model: String, val key: String)

    /** 앱 설정의 주소를 정리: https 만, 끝 슬래시와 /chat/completions 제거. 잘못되면 null. */
    fun normalizeBase(url: String?): String? {
        var u = url?.trim().orEmpty()
        if (u.isEmpty()) return null
        u = u.trimEnd('/')
        if (u.endsWith("/chat/completions")) u = u.removeSuffix("/chat/completions").trimEnd('/')
        if (!u.startsWith("https://")) return null
        val rest = u.removePrefix("https://")
        if (rest.isEmpty() || rest.startsWith("/")) return null
        if (rest.any { it.isWhitespace() || it == '@' || it == '\\' }) return null
        val host = rest.substringBefore('/')
        if (host.length < 4 || !host.contains('.')) return null
        val path = rest.substringAfter('/', "")
        if (path.split('/').any { it == ".." }) return null
        return u
    }

    /** OpenAI 호환 채팅 주소: {base}/chat/completions */
    fun endpoint(base: String?): String? {
        val b = normalizeBase(base) ?: return null
        return "$b/chat/completions"
    }

    fun modelOr(model: String?): String = model?.trim()?.takeIf { it.isNotEmpty() } ?: DEFAULT_MODEL

    /** 이번 요청에 보낼 사용자 문장. question 이 비면 첫 질문(풀이/설명), 있으면 같은 화면으로 이어 묻기. */
    fun promptFor(mode: String, question: String? = null): String {
        val q = question?.trim().orEmpty()
        if (mode == MODE_SOLVE) {
            return if (q.isEmpty()) PROMPT_SOLVE else "$PROMPT_SOLVE\n\n$FOLLOW_LEAD_SOLVE\n내 질문: $q"
        }
        return if (q.isEmpty()) PROMPT_EXPLAIN else "$PROMPT_EXPLAIN\n\n$FOLLOW_LEAD_EXPLAIN\n내 질문: $q"
    }

    fun titleFor(mode: String): String = if (mode == MODE_SOLVE) "화면 풀이" else "화면 설명"

    /** OpenAI 멀티모달 요청 본문: text + image_url(data URL) 한 쌍, stream=false. */
    fun requestBody(model: String, prompt: String, imageDataUrl: String): String {
        val content = JSONArray()
            .put(JSONObject().put("type", "text").put("text", prompt))
            .put(
                JSONObject()
                    .put("type", "image_url")
                    .put("image_url", JSONObject().put("url", imageDataUrl)),
            )
        val message = JSONObject().put("role", "user").put("content", content)
        return JSONObject()
            .put("model", modelOr(model))
            .put("stream", false)
            .put("messages", JSONArray().put(message))
            .toString()
    }

    /** 응답 JSON 에서 choices[0].message.content 를 꺼낸다 (문자열 또는 조각 배열). */
    fun parseAnswer(json: String): String? {
        return try {
            val root = JSONObject(json)
            val choices = root.optJSONArray("choices") ?: return null
            val first = choices.optJSONObject(0) ?: return null
            val message = first.optJSONObject("message") ?: return null
            val raw = when (val c = message.opt("content")) {
                is String -> c
                is JSONArray -> buildString {
                    for (i in 0 until c.length()) {
                        val part = c.optJSONObject(i)
                        if (part != null) append(part.optString("text")) else append(c.optString(i))
                    }
                }
                else -> null
            } ?: return null
            cleanAnswer(raw).ifEmpty { null }
        } catch (_: Exception) {
            null
        }
    }

    /** 보여 주기용 정리: 사고 과정 태그, 굵게/제목/목록/코드 기호를 걷어 내고 빈 줄을 다듬는다. */
    fun cleanAnswer(raw: String): String {
        val noThink = stripThink(raw)
        return noThink.replace("\r", "")
            .split('\n')
            .map { line ->
                line.replace(Regex("\\*\\*(.*?)\\*\\*"), "$1")
                    .replace(Regex("__(.*?)__"), "$1")
                    .replace(Regex("^#{1,6}\\s*"), "")
                    .replace(Regex("^\\s*[-*•]\\s+"), "· ")
                    .replace(Regex("`([^`]*)`"), "$1")
                    .trimEnd()
            }
            .joinToString("\n")
            .replace(Regex("\n{3,}"), "\n\n")
            .trim()
    }

    private fun stripThink(text: String): String =
        // 앞뒤 꺾쇠 사이에 보이지 않는 글자(U+200B)가 낀 모델도, 순수 <think> 모델도 함께 걷어 낸다.
        text.replace(Regex("<\u200B?think>[\\s\\S]*?(</\u200B?think>|$)"), "").trim()

    /** 음성(TTS)으로 읽을 글: 기호를 걷어 내고 줄바꿈을 쉼표로 바꿔 자연스럽게, 최대 max 자. */
    fun ttsText(answer: String, max: Int = 900): String {
        val clean = cleanAnswer(answer)
        val spoken = clean
            .replace("**", "")
            .replace("__", "")
            .replace("`", "")
            .split('\n')
            .map { it.trim().trimEnd(':', '：').trim() }
            .filter { it.isNotEmpty() }
            .joinToString(", ")
            .replace(Regex("[,，]\\s*[,，]+"), ", ")
            .replace(Regex("\\s+"), " ")
            .trim()
        if (max <= 0 || spoken.length <= max) return spoken
        return spoken.take(max - 1).trimEnd() + "…"
    }

    /** 사진이 구름 한도(1,800,000자)를 넘는가. */
    fun tooLarge(image: String?): Boolean = (image?.length ?: 0) > MAX_IMAGE_CHARS

    /** 서버가 오류를 돌려줬을 때의 한글 안내. (열쇠 값은 절대 넣지 않는다) */
    fun errorText(code: Int): String = when {
        code == 401 || code == 403 -> "구름 열쇠를 받아들이지 않았어요($code). 앱 설정에서 열쇠를 다시 넣어 주세요."
        code == 402 -> "구름 열쇠의 크레딧을 다 썼어요(402)."
        code == 413 -> "화면 사진이 너무 커서 받지 못했어요(413). '다시 찍기'로 한 번 더 찍어 주세요."
        code == 429 -> "지금 사용 한도를 다 썼어요(429). 잠시 뒤에 다시 해 보세요."
        code == 400 || code == 415 || code == 422 -> "서버가 이 화면 사진을 받지 않았어요($code). '다시 찍기'로 한 번 더 찍어 주세요."
        code in 500..599 -> "서버가 잠시 바빠요($code). 잠시 뒤에 다시 해 보세요."
        else -> "화면을 풀지 못했어요(HTTP $code). 다시 해 보세요."
    }

    fun networkError(): String = "인터넷에 연결할 수 없어요. 연결을 확인하고 다시 해 보세요."
    fun timeoutError(): String = "서버 응답이 늦어요. 잠시 뒤에 '이어 묻기'로 다시 물어봐 주세요."
    fun missingKeyText(): String = "앱 설정에서 구름 열쇠(gk_...)를 먼저 넣어 주세요."
    fun badBaseText(): String = "앱 설정의 구름 주소가 올바르지 않아요. https 주소로 다시 넣어 주세요."
    fun noSnapshotText(): String = "화면 사진이 없어요. '다시 찍기'를 눌러 주세요."
    fun tooLargeText(): String = "화면 사진이 너무 커서 보낼 수 없어요(413). '다시 찍기'를 눌러 한 번 더 찍어 주세요."
    fun emptyResponseText(): String = "서버 응답을 알아보지 못했어요. 다시 해 보세요."
}

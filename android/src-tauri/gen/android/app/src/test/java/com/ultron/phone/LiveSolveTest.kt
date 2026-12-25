package com.ultron.phone

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LiveSolveTest {
    private val jpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA=="

    @Test fun promptsMatchTheBriefWordForWord() {
        assertEquals("이 화면의 문제를 풀어 줘. 공식, 대입, 정답을 한국어로 쉽게 알려 줘.", LiveSolve.PROMPT_SOLVE)
        assertEquals("이 화면 뭐야? 한국어로 쉽게 설명해 줘.", LiveSolve.PROMPT_EXPLAIN)
        assertEquals(LiveSolve.PROMPT_SOLVE, LiveSolve.promptFor(LiveSolve.MODE_SOLVE))
        assertEquals(LiveSolve.PROMPT_EXPLAIN, LiveSolve.promptFor(LiveSolve.MODE_EXPLAIN))
        assertEquals(LiveSolve.PROMPT_EXPLAIN, LiveSolve.promptFor("그 밖의 모드"))
        assertEquals("화면 풀이", LiveSolve.titleFor(LiveSolve.MODE_SOLVE))
        assertEquals("화면 설명", LiveSolve.titleFor(LiveSolve.MODE_EXPLAIN))
    }

    @Test fun solvePromptTurnsOnCloversProblemModeAndExplainNeverDoes() {
        // 풀이 문장: 구름이 문제 풀이 모드(공식→대입→최종 답→함정)로 바뀌는 말이 들어간다
        assertTrue(LiveSolve.PROMPT_SOLVE.contains("문제"))
        assertTrue(LiveSolve.PROMPT_SOLVE.contains("정답"))
        // 설명 문장: 문제 풀이 방아쇠도, 파일럿 문구도 들어가면 안 된다
        for (bad in LiveSolve.SOLVE_TRIGGERS) {
            assertFalse("explain has $bad", LiveSolve.PROMPT_EXPLAIN.contains(bad))
            assertFalse("follow lead has $bad", LiveSolve.FOLLOW_LEAD_EXPLAIN.contains(bad))
        }
        for (bad in LiveSolve.PILOT_MARKERS) {
            assertFalse("explain has $bad", LiveSolve.PROMPT_EXPLAIN.contains(bad))
            assertFalse("solve has $bad", LiveSolve.PROMPT_SOLVE.contains(bad))
        }
        // 이어 묻기(중립 질문)도 같은 규칙을 지킨다
        val follow = LiveSolve.promptFor(LiveSolve.MODE_EXPLAIN, "저 버튼이 뭐야?")
        for (bad in LiveSolve.SOLVE_TRIGGERS) assertFalse("follow has $bad", follow.contains(bad))
        assertTrue(follow.startsWith(LiveSolve.PROMPT_EXPLAIN))
        assertTrue(follow.contains("저 버튼이 뭐야?"))
        val followSolve = LiveSolve.promptFor(LiveSolve.MODE_SOLVE, "3번 보기 다시")
        assertTrue(followSolve.startsWith(LiveSolve.PROMPT_SOLVE))
        assertTrue(followSolve.contains("3번 보기 다시"))
        // 빈 질문은 첫 질문과 같다
        assertEquals(LiveSolve.PROMPT_EXPLAIN, LiveSolve.promptFor(LiveSolve.MODE_EXPLAIN, "   "))
        assertEquals(LiveSolve.PROMPT_SOLVE, LiveSolve.promptFor(LiveSolve.MODE_SOLVE, null))
    }

    @Test fun normalizeBaseAcceptsOnlyHttpsCloverLikeEndpoints() {
        assertEquals(
            "https://si-character-server.seacat.workers.dev/v1",
            LiveSolve.normalizeBase("https://si-character-server.seacat.workers.dev/v1/"),
        )
        assertEquals(
            "https://si-character-server.seacat.workers.dev/v1",
            LiveSolve.normalizeBase("  https://si-character-server.seacat.workers.dev/v1/chat/completions/  "),
        )
        assertEquals(
            "https://si-character-server.seacat.workers.dev/v1/chat/completions",
            LiveSolve.endpoint("https://si-character-server.seacat.workers.dev/v1/"),
        )
        assertNull(LiveSolve.normalizeBase("http://si-character-server.seacat.workers.dev/v1"))
        assertNull(LiveSolve.normalizeBase(""))
        assertNull(LiveSolve.normalizeBase(null))
        assertNull(LiveSolve.normalizeBase("not a url"))
        assertNull(LiveSolve.normalizeBase("https://user@evil.example.com/v1"))
        assertNull(LiveSolve.normalizeBase("https://example.com/v1/../../etc"))
        assertNull(LiveSolve.normalizeBase("https://localhost/v1"))
        assertNull(LiveSolve.endpoint("ftp://example.com"))
        assertEquals("grum", LiveSolve.modelOr(null))
        assertEquals("grum", LiveSolve.modelOr("  "))
        assertEquals("grum-v2", LiveSolve.modelOr(" grum-v2 "))
    }

    @Test fun requestBodyIsOpenAiMultimodalWithOneImageAndNoStreaming() {
        val prompt = "이 화면의 문제를 풀어 줘. \"따옴표\"와\n줄바꿈도 안전한가?"
        val raw = LiveSolve.requestBody("grum", prompt, jpeg)
        val root = JSONObject(raw)
        assertEquals("grum", root.getString("model"))
        assertFalse(root.getBoolean("stream"))
        val messages = root.getJSONArray("messages")
        assertEquals(1, messages.length())
        val msg = messages.getJSONObject(0)
        assertEquals("user", msg.getString("role"))
        val content = msg.getJSONArray("content")
        assertEquals(2, content.length())
        assertEquals("text", content.getJSONObject(0).getString("type"))
        assertEquals(prompt, content.getJSONObject(0).getString("text"))
        assertEquals("image_url", content.getJSONObject(1).getString("type"))
        assertEquals(jpeg, content.getJSONObject(1).getJSONObject("image_url").getString("url"))
        // 모델이 비면 기본 "grum"
        assertEquals("grum", JSONObject(LiveSolve.requestBody("", "x", jpeg)).getString("model"))
    }

    @Test fun parseAnswerReadsChoicesContentAsStringOrParts() {
        val str = """{"choices":[{"message":{"role":"assistant","content":"공식: V=IR\n대입: 2×3\n최종 답: 6V"}}]}"""
        assertEquals("공식: V=IR\n대입: 2×3\n최종 답: 6V", LiveSolve.parseAnswer(str))

        val parts = """{"choices":[{"message":{"content":[{"type":"text","text":"공식: "},{"type":"text","text":"P=VI"}]}}]}"""
        assertEquals("공식: P=VI", LiveSolve.parseAnswer(parts))

        val think = """{"choices":[{"message":{"content":"<think>숨은 계산</​think>최종 답: 42"}}]}"""
        assertEquals("최종 답: 42", LiveSolve.parseAnswer(think))
        val plainThink = """{"choices":[{"message":{"content":"<think>1+1</think>최종 답: 2"}}]}"""
        assertEquals("최종 답: 2", LiveSolve.parseAnswer(plainThink))

        assertNull(LiveSolve.parseAnswer("not json"))
        assertNull(LiveSolve.parseAnswer("{}"))
        assertNull(LiveSolve.parseAnswer("""{"choices":[]}"""))
        assertNull(LiveSolve.parseAnswer("""{"choices":[{"message":{"content":"   "}}]}"""))
    }

    @Test fun cleanAnswerAndTtsTextSpeakPlainKorean() {
        val raw = "## 풀이\n**공식**: P = VI\n\n- 100 V × 2 A\n`P = 200 W`\n\n\n최종 답: 200 W  \n"
        val clean = LiveSolve.cleanAnswer(raw)
        assertEquals("풀이\n공식: P = VI\n\n· 100 V × 2 A\nP = 200 W\n\n최종 답: 200 W", clean)

        val spoken = LiveSolve.ttsText(raw)
        assertFalse(spoken.contains("**"))
        assertFalse(spoken.contains("`"))
        assertFalse(spoken.contains("\n"))
        assertTrue(spoken.contains("최종 답: 200 W"))
        assertTrue(spoken.contains(", "))

        val short = LiveSolve.ttsText("가나다라마바사아자차카타파하", max = 8)
        assertEquals(8, short.length)
        assertTrue(short.endsWith("…"))
        assertEquals("", LiveSolve.ttsText("   \n  "))
    }

    @Test fun imageSizeGuardMatchesCloverLimit() {
        assertFalse(LiveSolve.tooLarge("a".repeat(LiveSolve.MAX_IMAGE_CHARS)))
        assertTrue(LiveSolve.tooLarge("a".repeat(LiveSolve.MAX_IMAGE_CHARS + 1)))
        assertFalse(LiveSolve.tooLarge(null)) // 사진이 아예 없으면 크기 문제가 아니라 '다시 찍기' 안내로 간다
        assertEquals(1_800_000, LiveSolve.MAX_IMAGE_CHARS)
    }

    @Test fun errorsBecomeKoreanGuidanceWithoutThrowing() {
        assertTrue(LiveSolve.errorText(401).contains("열쇠"))
        assertTrue(LiveSolve.errorText(403).contains("열쇠"))
        assertTrue(LiveSolve.errorText(402).contains("크레딧"))
        assertTrue(LiveSolve.errorText(413).contains("너무 커서"))
        assertTrue(LiveSolve.errorText(429).contains("한도"))
        assertTrue(LiveSolve.errorText(500).contains("잠시"))
        assertTrue(LiveSolve.errorText(503).contains("503"))
        assertTrue(LiveSolve.errorText(418).contains("418"))
        assertTrue(LiveSolve.networkError().contains("인터넷"))
        assertTrue(LiveSolve.timeoutError().contains("늦어요"))
        assertTrue(LiveSolve.missingKeyText().contains("구름 열쇠"))
        assertTrue(LiveSolve.badBaseText().contains("구름 주소"))
        assertTrue(LiveSolve.noSnapshotText().contains("다시 찍기"))
        assertTrue(LiveSolve.tooLargeText().contains("413"))
        assertNotNull(LiveSolve.emptyResponseText())
        for (s in listOf(LiveSolve.PROMPT_SOLVE, LiveSolve.PROMPT_EXPLAIN, LiveSolve.FOLLOW_LEAD_SOLVE, LiveSolve.FOLLOW_LEAD_EXPLAIN)) {
            assertFalse(s.contains("gk_"))
        }
    }
}

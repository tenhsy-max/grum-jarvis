package com.ultron.phone

import kotlin.math.PI
import kotlin.math.acos
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * 뉴럴 입자 오브(v5)의 순수 수학 — Android 클래스가 없어 JVM 단위 테스트(OrbMathTest.kt)로 그대로 검증한다.
 *
 * 첨부 이미지(파란 입자 구름 + 안쪽 시냅스 신경망)를 Canvas 로 그리기 위한 계산만 담는다:
 *  - 입자 220개: 구면(겉껍질 86%↑, 안쪽 14%)에 고르게 흩어지고 크기·알파·반짝임 위상이 다르다.
 *  - 유기적 껍질: 다중 sin/cos 위상으로 천천히 울렁이는 반지름(단위구 1 기준).
 *  - 노드 14개 + 가까운 노드끼리 잇는 시냅스 쌍(회전은 거리를 바꾸지 않으므로 한 번만 계산).
 *  - 상태(idle/thinking/speaking)에 따라 에너지·회전 속도·밝기·울렁임이 달라진다.
 */
object OrbMath {
    const val STATE_IDLE = 0
    const val STATE_THINKING = 1
    const val STATE_SPEAKING = 2

    const val PARTICLE_COUNT = 220
    const val NODE_COUNT = 14
    const val SYNAPSE_MAX_DIST = 0.62f
    const val TWO_PI = 2f * PI.toFloat()

    /** 입자 하나: 방위각 theta, 극각 phi, 반지름(단위구 1 기준), 크기(dp), 알파, 반짝임 위상, 팔레트 색 번호(0..3). */
    data class Particle(
        val theta: Float,
        val phi: Float,
        val radius: Float,
        val size: Float,
        val alpha: Float,
        val twinkle: Float,
        val color: Int,
    )

    data class Vec3(val x: Float, val y: Float, val z: Float)

    /** 투영 결과: 화면 좌표(px), 깊이(-1 뒤 .. 1 앞), 원근 배율(1 근처). */
    data class Screen(val x: Float, val y: Float, val depth: Float, val scale: Float)

    /** 상태별 애니메이션: 에너지 0..1, 회전 속도(rad/s), 밝기 0..1, 울렁임 0..1. */
    data class Frame(val energy: Float, val spin: Float, val brightness: Float, val wobble: Float)

    fun fract(x: Float): Float = x - floor(x)

    /** 결정적 난수 0..1 — 같은 seed 면 앱을 다시 켜도 같은 입자 배치. */
    fun rand(seed: Int): Float {
        val s = (seed.toLong() * 1103515245L + 12345L + 0x9E3779B9L) and 0x7FFFFFFFL
        val m = (s xor (s shr 13)) * 1274126177L
        return (((m and 0x7FFFFFFFL) shr 7) and 0xFFFF).toFloat() / 65535f
    }

    /** 입자 배치: 6개 중 1개는 안쪽 껍질, 나머지는 표면 주변을 감돈다. */
    fun particles(count: Int = PARTICLE_COUNT): List<Particle> =
        (0 until count).map { i ->
            val b = i * 9
            val theta = rand(b + 1) * TWO_PI
            val phi = acos((2f * rand(b + 2) - 1f).coerceIn(-1f, 1f))
            val inner = i % 7 == 6
            val radius = if (inner) 0.42f + 0.34f * rand(b + 3) else 0.86f + 0.20f * rand(b + 3)
            Particle(
                theta = theta,
                phi = phi,
                radius = radius,
                size = 0.55f + 1.35f * rand(b + 4),
                alpha = 0.30f + 0.60f * rand(b + 5),
                twinkle = rand(b + 6) * TWO_PI,
                color = (rand(b + 7) * 4f).toInt().coerceIn(0, 3),
            )
        }

    /** 구면 단위벡터 (theta 방위각, phi 극각). +y 가 화면 위쪽. */
    fun unit(theta: Float, phi: Float): Vec3 {
        val sp = sin(phi)
        return Vec3(sp * cos(theta), cos(phi), sp * sin(theta))
    }

    /**
     * 유기적 껍질 반지름(단위구 1 기준): 여러 sin/cos 위상이 천천히 돌며 울렁인다.
     * theta(방위각), y(높이 -1..1), t(초), energy(0..1 = 상태 속도/강도).
     */
    fun shell(theta: Float, y: Float, t: Float, energy: Float, seed: Float = 0f): Float {
        val e = energy.coerceIn(0f, 1f)
        val tt = t * (0.55f + 0.75f * e) + seed
        val wob = 0.10f * sin(2f * theta + tt) +
            0.075f * cos(3f * theta - tt * 0.8f + y * 2.1f) +
            0.05f * sin(4f * theta + y * 3.3f - tt * 0.6f) +
            0.05f * cos(y * PI.toFloat() + tt * 0.45f)
        return 1f + wob * (0.65f + 0.55f * e)
    }

    /** 화면 2D 윤곽(껍질) 반지름: 울렁이는 테두리를 그리는 데 쓴다 (angle = 화면 중심 기준 각). */
    fun contour(angle: Float, t: Float, energy: Float, seed: Float = 0f): Float {
        val e = energy.coerceIn(0f, 1f)
        val tt = t * (0.55f + 0.75f * e) + seed
        val wob = 0.11f * sin(2f * angle + tt) +
            0.08f * cos(3f * angle - tt * 0.7f) +
            0.05f * sin(5f * angle + tt * 0.5f)
        return 1f + wob * (0.65f + 0.55f * e)
    }

    /** Y축(yaw) → X축(pitch) 순서로 회전. 길이를 보존한다. */
    fun rotate(p: Vec3, yaw: Float, pitch: Float): Vec3 {
        val cy = cos(yaw)
        val sy = sin(yaw)
        val x1 = p.x * cy + p.z * sy
        val z1 = -p.x * sy + p.z * cy
        val cp = cos(pitch)
        val sp = sin(pitch)
        return Vec3(x1, p.y * cp - z1 * sp, p.y * sp + z1 * cp)
    }

    /** 원근 투영: 반지름 scale(px) 인 단위구 → 화면 좌표. depth -1(뒤)..1(앞). */
    fun project(v: Vec3, cx: Float, cy: Float, scale: Float, focal: Float = 3.4f): Screen {
        val w = (focal - v.z).coerceAtLeast(0.3f)
        val k = focal / w
        return Screen(cx + v.x * scale * k, cy - v.y * scale * k, v.z.coerceIn(-1f, 1f), k)
    }

    /** 내부 신경망 노드(단위구 안, 반지름 0.20..0.76) — 결정적. */
    fun nodes(count: Int = NODE_COUNT): List<Vec3> =
        (0 until count).map { i ->
            val b = 500 + i * 5
            val theta = rand(b + 1) * TWO_PI
            val phi = acos((2f * rand(b + 2) - 1f).coerceIn(-1f, 1f))
            val r = 0.20f + 0.56f * sqrt(rand(b + 3))
            val u = unit(theta, phi)
            Vec3(u.x * r, u.y * r, u.z * r)
        }

    /** 가까운 노드끼리 잇는 시냅스 쌍 — 회전은 거리를 바꾸지 않으므로 한 번만 계산한다. */
    fun links(nodes: List<Vec3>, maxDist: Float = SYNAPSE_MAX_DIST): List<Pair<Int, Int>> {
        val out = ArrayList<Pair<Int, Int>>()
        for (i in nodes.indices) for (j in i + 1 until nodes.size) {
            val a = nodes[i]
            val b = nodes[j]
            val dx = a.x - b.x
            val dy = a.y - b.y
            val dz = a.z - b.z
            if (sqrt(dx * dx + dy * dy + dz * dz) <= maxDist) out.add(i to j)
        }
        return out
    }

    /** 시냅스 선 밝기 0..1: 선마다 위상이 달라 천천히 깜빡인다. */
    fun synapseGlow(index: Int, t: Float, energy: Float): Float {
        val e = energy.coerceIn(0f, 1f)
        val w = 0.5f + 0.5f * sin(t * (0.9f + 1.7f * e) + index * 1.618f)
        return (0.18f + 0.72f * w) * (0.55f + 0.45f * e)
    }

    /**
     * 상태별 반응:
     *  - 평소: 천천히 울렁(에너지 0.28, 느린 회전, 은은한 숨쉬기 밝기).
     *  - 캡처·생각 중: 빠르게 회전하고 밝게 맥동.
     *  - 말하는 중: 중간 속도로 리듬 있게 맥동.
     */
    fun frame(state: Int, t: Float): Frame {
        val b2 = 0.5f + 0.5f * sin(TWO_PI * t / 3.2f)
        return when (state) {
            STATE_THINKING -> Frame(1f, 1.55f, 0.72f + 0.28f * (0.5f + 0.5f * sin(TWO_PI * 1.9f * t)), 1f)
            STATE_SPEAKING -> Frame(0.72f, 0.85f, 0.62f + 0.38f * (0.5f + 0.5f * sin(TWO_PI * 2.6f * t)), 0.85f)
            else -> Frame(0.28f, 0.34f, 0.46f + 0.16f * b2, 0.6f)
        }
    }

    fun stateName(state: Int): String = when (state) {
        STATE_THINKING -> "thinking"
        STATE_SPEAKING -> "speaking"
        else -> "idle"
    }
}

package com.ultron.phone

import kotlin.math.PI
import kotlin.math.hypot
import kotlin.math.sin

/**
 * 바탕화면 오브가 스스로 천천히 돌아다니는 계산 — Android 클래스가 없는 순수 Kotlin이라
 * JVM 단위 테스트(OrbRoamTest.kt)로 그대로 검증한다.
 *
 * 좌표는 오브 창의 왼쪽 위 (x, y). 화면 안 범위는 0..(화면크기 - 오브크기).
 */
object OrbRoam {
    const val LEFT = "left"
    const val RIGHT = "right"
    const val TOP = "top"
    const val BOTTOM = "bottom"

    data class EdgeSnap(val edge: String, val x: Int, val y: Int)
    data class Target(val x: Int, val y: Int)
    data class Step(val x: Float, val y: Float, val arrived: Boolean)

    /** 화면 밖으로 나가지 않게 좌표를 안으로 접는다. 화면이 오브보다 작아도 음수가 되지 않는다. */
    fun clamp(x: Int, y: Int, screenW: Int, screenH: Int, size: Int): Pair<Int, Int> {
        val maxX = maxOf(0, screenW - size)
        val maxY = maxOf(0, screenH - size)
        return x.coerceIn(0, maxX) to y.coerceIn(0, maxY)
    }

    /** 가장 가까운 화면 가장자리와, 그 가장자리에 딱 붙였을 때의 좌표. 손을 놓으면 여기로 살짝 붙는다. */
    fun nearestEdge(x: Int, y: Int, screenW: Int, screenH: Int, size: Int): EdgeSnap {
        val maxX = maxOf(0, screenW - size)
        val maxY = maxOf(0, screenH - size)
        val cx = x.coerceIn(0, maxX)
        val cy = y.coerceIn(0, maxY)
        val dl = cx
        val dr = maxX - cx
        val dt = cy
        val db = maxY - cy
        val least = minOf(dl, dr, dt, db)
        return when (least) {
            dl -> EdgeSnap(LEFT, 0, cy)
            dr -> EdgeSnap(RIGHT, maxX, cy)
            dt -> EdgeSnap(TOP, cx, 0)
            else -> EdgeSnap(BOTTOM, cx, maxY)
        }
    }

    /** 가장자리를 따라 조금 움직인 지점. r1·r2 는 0..1 난수 두 개. 대개 같은 가장자리(72%), 가끔 옆 가장자리. */
    fun nextTarget(edge: String, x: Int, y: Int, screenW: Int, screenH: Int, size: Int, r1: Float, r2: Float): Target {
        val maxX = maxOf(0, screenW - size)
        val maxY = maxOf(0, screenH - size)
        val next = if (r1 < 0.28f) adjacent(edge, r2 < 0.5f) else edge
        val r = r2.coerceIn(0f, 1f)
        return when (next) {
            LEFT -> Target(0, along(y, maxY, r))
            RIGHT -> Target(maxX, along(y, maxY, r))
            TOP -> Target(along(x, maxX, r), 0)
            else -> Target(along(x, maxX, r), maxY)
        }
    }

    /** 지금 자리에서 가장자리를 따라 화면의 ±35% 안쪽으로만 간다: 화면을 가로질러 튀지 않는다. */
    private fun along(pos: Int, max: Int, r: Float): Int {
        if (max <= 0) return 0
        val lo = maxOf(0, pos - (max * 0.35f).toInt())
        val hi = minOf(max, pos + (max * 0.35f).toInt())
        return (lo + ((hi - lo) * r).toInt()).coerceIn(0, max)
    }

    private fun adjacent(edge: String, forward: Boolean): String = when (edge) {
        LEFT -> if (forward) TOP else BOTTOM
        RIGHT -> if (forward) BOTTOM else TOP
        TOP -> if (forward) RIGHT else LEFT
        else -> if (forward) LEFT else RIGHT
    }

    /** 한 프레임 이동: 목표까지 최대 speed*dt 픽셀. 다 왔으면 arrived = true. */
    fun stepToward(x: Float, y: Float, tx: Float, ty: Float, speed: Float, dt: Float): Step {
        val dx = tx - x
        val dy = ty - y
        val dist = hypot(dx.toDouble(), dy.toDouble()).toFloat()
        val move = maxOf(0f, speed) * maxOf(0f, dt)
        if (dist <= move || dist == 0f) return Step(tx, ty, true)
        val k = move / dist
        return Step(x + dx * k, y + dy * k, false)
    }

    /** 숨쉬기 0..1: 주기 periodSec 동안 천천히 부풀었다 가라앉는다. */
    fun breath(tSec: Float, periodSec: Float = 3.2f): Float {
        if (periodSec <= 0f) return 0.5f
        return ((sin(2.0 * PI * tSec / periodSec) + 1.0) / 2.0).toFloat()
    }
}

/** 화면 캡처 크기 계산 — 긴 변을 maxSide 이하로 줄이고 가로세로 비율은 유지한다. */
object ScreenShotMath {
    data class Scaled(val width: Int, val height: Int)

    fun scaled(screenW: Int, screenH: Int, maxSide: Int): Scaled {
        val sw = maxOf(1, screenW)
        val sh = maxOf(1, screenH)
        val longSide = maxOf(sw, sh)
        val limit = maxOf(1, maxSide)
        if (longSide <= limit) return Scaled(sw, sh)
        val scale = limit.toFloat() / longSide.toFloat()
        return Scaled(
            (sw * scale + 0.5f).toInt().coerceIn(1, limit),
            (sh * scale + 0.5f).toInt().coerceIn(1, limit),
        )
    }
}

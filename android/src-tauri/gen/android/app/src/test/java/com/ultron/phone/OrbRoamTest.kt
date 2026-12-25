package com.ultron.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OrbRoamTest {
    @Test fun clampKeepsTheOrbOnScreen() {
        assertEquals(900 to 0, OrbRoam.clamp(5000, -20, 1000, 500, 100))
        assertEquals(0 to 0, OrbRoam.clamp(-30, -30, 1000, 500, 100))
        assertEquals(700 to 400, OrbRoam.clamp(700, 400, 1000, 500, 100))
        // 화면보다 오브가 커도 음수로 가지 않는다.
        assertEquals(0 to 0, OrbRoam.clamp(10, 10, 40, 40, 100))
    }

    @Test fun nearestEdgeSnapsToTheClosestSide() {
        assertEquals(OrbRoam.EdgeSnap(OrbRoam.RIGHT, 900, 200), OrbRoam.nearestEdge(880, 200, 1000, 500, 100))
        assertEquals(OrbRoam.EdgeSnap(OrbRoam.LEFT, 0, 200), OrbRoam.nearestEdge(15, 200, 1000, 500, 100))
        assertEquals(OrbRoam.EdgeSnap(OrbRoam.TOP, 400, 0), OrbRoam.nearestEdge(400, 10, 1000, 500, 100))
        assertEquals(OrbRoam.EdgeSnap(OrbRoam.BOTTOM, 400, 400), OrbRoam.nearestEdge(400, 380, 1000, 500, 100))
    }

    @Test fun roamingTargetStaysNearTheSameEdge() {
        // 같은 가장자리(r1 >= 0.28): y는 지금 위치 ±35%(500의 35% = 175) 안쪽에서만 고른다.
        for (r2 in listOf(0f, 0.25f, 0.5f, 0.75f, 1f)) {
            val t = OrbRoam.nextTarget(OrbRoam.RIGHT, 900, 200, 1000, 600, 100, 0.9f, r2)
            assertEquals(900, t.x)
            assertTrue("y=${t.y}", t.y in 25..375)
        }
        assertEquals(25, OrbRoam.nextTarget(OrbRoam.RIGHT, 900, 200, 1000, 600, 100, 0.9f, 0f).y)
        assertEquals(375, OrbRoam.nextTarget(OrbRoam.RIGHT, 900, 200, 1000, 600, 100, 0.9f, 1f).y)
        // 가끔 옆 가장자리(r1 < 0.28)로: right → r2<0.5면 bottom, 아니면 top
        val toBottom = OrbRoam.nextTarget(OrbRoam.RIGHT, 900, 300, 1000, 600, 100, 0.1f, 0.4f)
        assertTrue(toBottom.x in 0..900)
        assertEquals(500, toBottom.y)
        assertEquals(0, OrbRoam.nextTarget(OrbRoam.RIGHT, 900, 300, 1000, 600, 100, 0.1f, 0.9f).y)
    }

    @Test fun stepTowardMovesSlowyAndArrives() {
        val half = OrbRoam.stepToward(0f, 0f, 100f, 0f, speed = 10f, dt = 1f)
        assertEquals(10f, half.x, 0.01f)
        assertFalse(half.arrived)

        val end = OrbRoam.stepToward(95f, 0f, 100f, 0f, speed = 10f, dt = 1f)
        assertEquals(100f, end.x, 0.01f)
        assertTrue(end.arrived)

        // 14dp/s × 0.045s = 0.63px: 100px 가는 데 약 160프레임(7초 이상) 걸려 방해되지 않는다.
        val slow = OrbRoam.stepToward(0f, 0f, 100f, 0f, speed = 14f, dt = 0.045f)
        assertTrue(slow.x < 1f)
    }

    @Test fun breathStaysBetweenZeroAndOne() {
        for (t in 0..40) {
            val b = OrbRoam.breath(t / 4f)
            assertTrue("t=$t b=$b", b in 0f..1f)
        }
        assertEquals(0.5f, OrbRoam.breath(0f), 0.001f)
        assertTrue(OrbRoam.breath(0.8f) > 0.99f) // 3.2초 주기의 꼭대기
    }

    @Test fun screenshotScaleKeepsRatioAndCapsLongSide() {
        // 세로 휴대폰: 1440×3200 → 긴 변 1280
        assertEquals(ScreenShotMath.Scaled(576, 1280), ScreenShotMath.scaled(1440, 3200, 1280))
        // 가로 패드: 2560×1600 → 1280×800
        assertEquals(ScreenShotMath.Scaled(1280, 800), ScreenShotMath.scaled(2560, 1600, 1280))
        // 작은 화면은 그대로
        assertEquals(ScreenShotMath.Scaled(800, 600), ScreenShotMath.scaled(800, 600, 1280))
        // 값이 이상해도 0 이하로 떨어지지 않는다
        assertEquals(ScreenShotMath.Scaled(1, 1), ScreenShotMath.scaled(0, 0, 1280))
    }
}

package com.ultron.phone

import kotlin.math.PI
import kotlin.math.sqrt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class OrbMathTest {
    @Test fun particlesAreDeterministicAndShapedLikeTheReferenceImage() {
        val a = OrbMath.particles()
        val b = OrbMath.particles()
        assertEquals(OrbMath.PARTICLE_COUNT, a.size)
        assertEquals(a, b) // 앱을 다시 켜도 같은 입자 배치

        var inner = 0
        for (p in a) {
            assertTrue("theta=${p.theta}", p.theta in 0f..OrbMath.TWO_PI)
            assertTrue("phi=${p.phi}", p.phi in 0f..PI.toFloat() + 0.001f)
            assertTrue("radius=${p.radius}", p.radius in 0.42f..1.07f)
            assertTrue("size=${p.size}", p.size in 0.55f..1.91f)
            assertTrue("alpha=${p.alpha}", p.alpha in 0.30f..0.91f)
            assertTrue("color=${p.color}", p.color in 0..3)
            if (p.radius < 0.8f) inner++
        }
        // 일부(약 1/7)는 안쪽에도 떠서 깊이감을 준다
        assertTrue("inner=$inner", inner in 25..40)
        // 색 팔레트 4가지를 모두 쓴다
        assertEquals(4, a.map { it.color }.toSet().size)
    }

    @Test fun shellAndContourWobbleOrganicallyWithinBounds() {
        var lo = 10f
        var hi = -10f
        for (i in 0 until 64) {
            val th = i / 64f * OrbMath.TWO_PI
            for (t in listOf(0f, 0.7f, 2.5f, 9f, 31f)) {
                for (e in listOf(0f, 0.4f, 1f)) {
                    val r = OrbMath.shell(th, (i % 11 - 5) / 5f, t, e)
                    if (r < lo) lo = r
                    if (r > hi) hi = r
                    assertTrue("shell=$r", r in 0.6f..1.4f)
                    val c = OrbMath.contour(th, t, e)
                    assertTrue("contour=$c", c in 0.6f..1.4f)
                }
            }
        }
        assertTrue("lo=$lo", lo < 0.85f)
        assertTrue("hi=$hi", hi > 1.15f)
        // 시간이 지나면 같은 각도의 반지름이 달라진다 (천천히 울렁임)
        assertNotEquals(OrbMath.shell(1.2f, 0.3f, 1f, 0.5f), OrbMath.shell(1.2f, 0.3f, 2.2f, 0.5f))
        assertNotEquals(OrbMath.contour(1.2f, 1f, 0.5f), OrbMath.contour(1.2f, 2.2f, 0.5f))
    }

    @Test fun higherEnergyMakesTheShellSwingWider() {
        fun range(energy: Float): Float {
            var lo = 10f
            var hi = -10f
            for (i in 0 until 128) {
                val r = OrbMath.contour(i / 128f * OrbMath.TWO_PI, 1.3f, energy)
                if (r < lo) lo = r
                if (r > hi) hi = r
            }
            return hi - lo
        }
        assertTrue(range(1f) > range(0.1f) * 1.5f)
    }

    @Test fun rotateKeepsLengthAndProjectPutsFrontLarger() {
        val v = OrbMath.Vec3(0.3f, -0.5f, 0.8f)
        val len = sqrt(0.3f * 0.3f + 0.5f * 0.5f + 0.8f * 0.8f)
        for (yaw in listOf(0f, 0.8f, 2.4f, 5.9f)) {
            val r = OrbMath.rotate(v, yaw, 0.35f)
            val l2 = sqrt(r.x * r.x + r.y * r.y + r.z * r.z)
            assertEquals(len, l2, 1e-3f)
        }
        val front = OrbMath.project(OrbMath.Vec3(0f, 0f, 0.9f), 100f, 100f, 50f)
        val back = OrbMath.project(OrbMath.Vec3(0f, 0f, -0.9f), 100f, 100f, 50f)
        assertTrue("front=${front.scale} back=${back.scale}", front.scale > back.scale)
        assertTrue(front.depth > back.depth)
        val center = OrbMath.project(OrbMath.Vec3(0f, 0f, 0f), 100f, 80f, 50f)
        assertEquals(100f, center.x, 0.001f)
        assertEquals(80f, center.y, 0.001f)
        // +y 는 화면 위쪽(작은 y)
        val up = OrbMath.project(OrbMath.Vec3(0f, 0.5f, 0f), 100f, 80f, 50f)
        assertTrue(up.y < 80f)
    }

    @Test fun neuralNetworkHasNodesInsideAndSynapseLinksOnlyBetweenCloseNodes() {
        val nodes = OrbMath.nodes()
        assertEquals(OrbMath.NODE_COUNT, nodes.size)
        assertEquals(nodes, OrbMath.nodes())
        for (n in nodes) {
            val r = sqrt(n.x * n.x + n.y * n.y + n.z * n.z)
            assertTrue("r=$r", r in 0.20f..0.77f)
        }
        val links = OrbMath.links(nodes)
        assertTrue("links=${links.size}", links.size >= 10)
        assertEquals(links.size, links.toSet().size) // 중복 쌍 없음
        for ((i, j) in links) {
            assertTrue(i < j)
            val a = nodes[i]
            val b = nodes[j]
            val dx = a.x - b.x
            val dy = a.y - b.y
            val dz = a.z - b.z
            assertTrue(sqrt(dx * dx + dy * dy + dz * dz) <= OrbMath.SYNAPSE_MAX_DIST + 1e-4f)
        }
        // 없는 연결은 거절된다
        val far = listOf(OrbMath.Vec3(-0.8f, 0f, 0f), OrbMath.Vec3(0.8f, 0f, 0f))
        assertTrue(OrbMath.links(far).isEmpty())
    }

    @Test fun synapseGlowFlickersPerLink() {
        val a = OrbMath.synapseGlow(0, 0.4f, 1f)
        val b = OrbMath.synapseGlow(0, 1.1f, 1f)
        assertNotEquals(a, b)
        for (t in 0..40) {
            val g = OrbMath.synapseGlow(7, t / 5f, 0.6f)
            assertTrue("g=$g", g in 0f..1f)
        }
    }

    @Test fun orbStatesDriveSpinAndPulse() {
        val idle = OrbMath.frame(OrbMath.STATE_IDLE, 0.3f)
        val thinking = OrbMath.frame(OrbMath.STATE_THINKING, 0.3f)
        val speaking = OrbMath.frame(OrbMath.STATE_SPEAKING, 0.3f)
        assertTrue(thinking.spin > speaking.spin)
        assertTrue(speaking.spin > idle.spin)
        assertEquals(1f, thinking.energy, 0.001f)
        assertTrue(idle.energy < 0.4f)
        assertTrue(OrbMath.frame(OrbMath.STATE_IDLE, 0f).wobble < thinking.wobble)

        var loSpeak = 10f
        var hiSpeak = -10f
        for (i in 0..100) {
            val t = i / 20f
            for (s in listOf(OrbMath.STATE_IDLE, OrbMath.STATE_THINKING, OrbMath.STATE_SPEAKING)) {
                val b = OrbMath.frame(s, t).brightness
                assertTrue("state=$s t=$t b=$b", b in 0f..1f)
            }
            val sb = OrbMath.frame(OrbMath.STATE_SPEAKING, t).brightness
            if (sb < loSpeak) loSpeak = sb
            if (sb > hiSpeak) hiSpeak = sb
        }
        // 말하는 중에는 리듬 있게 밝기가 오간다
        assertTrue("lo=$loSpeak hi=$hiSpeak", hiSpeak - loSpeak > 0.3f)
        assertEquals("thinking", OrbMath.stateName(OrbMath.STATE_THINKING))
        assertEquals("speaking", OrbMath.stateName(OrbMath.STATE_SPEAKING))
        assertEquals("idle", OrbMath.stateName(OrbMath.STATE_IDLE))
        for (s in 0..50) assertTrue(OrbMath.rand(s) in 0f..1f)
        assertEquals(OrbMath.rand(7), OrbMath.rand(7), 0f)
    }
}

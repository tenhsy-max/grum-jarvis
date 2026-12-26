package com.ultron.phone

import android.app.PendingIntent
import android.content.Intent
import android.graphics.drawable.Icon
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/**
 * 상단 빠른 설정의 '구름 자비스' 타일.
 * - 🪂 다이브가 켜져 있으면: 누르는 즉시 다이브를 멈추고 배지·번호표를 내려요 (PR #490: 타일 끄기 = 다이브 종료).
 * - 아니면: 앱이 열리고 바로 음성 대기(듣기)를 시작한다. 앱이 이미 떠 있으면
 *   MainActivity.askListen() 신호만 남기고, HUD가 화면에 돌아오는 순간 그 신호를 읽어 듣기 시작한다.
 */
class QuickTileService : TileService() {
    override fun onStartListening() {
        refresh()
    }

    override fun onClick() {
        super.onClick()
        if (DiveService.isActive()) {
            DiveService.stop("타일에서 다이브를 멈췄어.", flash = false)
            refresh()
            return
        }
        MainActivity.askListen()
        val intent = Intent(this, MainActivity::class.java).apply {
            action = Intent.ACTION_MAIN
            addCategory(Intent.CATEGORY_LAUNCHER)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            putExtra(MainActivity.EXTRA_LISTEN, true)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            // Android 14+: a tile may open the app only through a PendingIntent.
            val pending = PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            startActivityAndCollapse(pending)
        } else {
            @Suppress("DEPRECATION")
            startActivityAndCollapse(intent)
        }
    }

    private fun refresh() {
        val tile: Tile = qsTile ?: return
        val dive = DiveService.isActive()
        val now = MainActivity.listening
        tile.state = if (now || dive) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
        tile.label = getString(R.string.tile_name)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            tile.subtitle = when {
                dive -> "🪂 다이브 중 · 탭 멈춤"
                now -> "듣는 중"
                else -> "탭해서 말하기"
            }
        }
        tile.icon = Icon.createWithResource(this, android.R.drawable.ic_btn_speak_now)
        tile.updateTile()
    }
}

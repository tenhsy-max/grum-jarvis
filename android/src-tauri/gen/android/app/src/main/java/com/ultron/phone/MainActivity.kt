package com.ultron.phone

import android.graphics.Color
import android.os.Bundle
import android.view.View
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  companion object {
    /** 퀵타일·바탕화면 오브가 "열자마자 듣기"로 앱을 열 때 쓰는 extra */
    const val EXTRA_LISTEN = "grum_listen"

    @Volatile private var pendingListen = false

    /** 지금 듣는 중인지 (퀵타일·오브 표시용) */
    @Volatile var listening = false

    /** 바로 듣기 신호를 남긴다 (앱이 이미 떠 있어도 HUD가 화면에 돌아오면 읽는다). */
    fun askListen() {
      pendingListen = true
    }

    /** 한 번만 true: 웹(HUD)이 이 값을 보고 바로 음성 대기를 시작한다. */
    fun takePendingListen(): Boolean {
      val v = pendingListen
      pendingListen = false
      return v
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    // Ultron is always dark: light status and navigation icons, whatever the phone's theme.
    enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
    super.onCreate(savedInstanceState)
    if (intent?.getBooleanExtra(EXTRA_LISTEN, false) == true) {
      askListen()
      intent.removeExtra(EXTRA_LISTEN)
    }
    // Edge to edge, Android no longer makes room for the keyboard: lift Ultron above it.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { view, insets ->
      view.setPadding(0, 0, 0, insets.getInsets(WindowInsetsCompat.Type.ime()).bottom)
      insets
    }
  }
}

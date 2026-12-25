package com.ultron.phone

import android.content.Intent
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

    /** 오브 메뉴의 '화면 설명'·'새 화면 찍기'로 화면을 찍고 돌아올 때 쓰는 extra */
    const val EXTRA_SCREEN = "grum_screen"

    /** 오브 메뉴의 '문제 풀이'로 앱을 열 때 쓰는 extra */
    const val EXTRA_SOLVE = "grum_solve"

    /** v5: 오브 말풍선의 '앱에서 크게'로 앱 대화를 열 때 쓰는 extra (LiveRelay.pending 에 답이 있다) */
    const val EXTRA_LIVE = "grum_live"

    @Volatile private var pendingListen = false
    @Volatile private var pendingScreen = false
    @Volatile private var pendingSolve = false
    @Volatile private var pendingLive = false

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

    /** 화면 캡처 결과가 기다린다고 알린다. HUD가 plugin:ultronscreen|take 로 꺼내 간다. */
    fun askScreen() {
      pendingScreen = true
    }

    fun takePendingScreenOpen(): Boolean {
      val v = pendingScreen
      pendingScreen = false
      return v
    }

    /** 문제 풀이 모드로 열라는 신호. */
    fun askSolve() {
      pendingSolve = true
    }

    fun takePendingSolve(): Boolean {
      val v = pendingSolve
      pendingSolve = false
      return v
    }

    /** 오브의 실시간 풀이 답을 앱 대화로 가져왔다고 알린다. HUD 가 plugin:ultronscreen|take 로 꺼내 간다. */
    fun askLive() {
      pendingLive = true
    }

    fun takePendingLive(): Boolean {
      val v = pendingLive
      pendingLive = false
      return v
    }

    private fun readIntent(intent: Intent?) {
      if (intent == null) return
      if (intent.getBooleanExtra(EXTRA_LISTEN, false)) {
        askListen()
        intent.removeExtra(EXTRA_LISTEN)
      }
      if (intent.getBooleanExtra(EXTRA_SCREEN, false)) {
        askScreen()
        intent.removeExtra(EXTRA_SCREEN)
      }
      if (intent.getBooleanExtra(EXTRA_SOLVE, false)) {
        askSolve()
        intent.removeExtra(EXTRA_SOLVE)
      }
      if (intent.getBooleanExtra(EXTRA_LIVE, false)) {
        askLive()
        intent.removeExtra(EXTRA_LIVE)
      }
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    // Ultron is always dark: light status and navigation icons, whatever the phone's theme.
    enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
    super.onCreate(savedInstanceState)
    readIntent(intent)
    // Edge to edge, Android no longer makes room for the keyboard: lift Ultron above it.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { view, insets ->
      view.setPadding(0, 0, 0, insets.getInsets(WindowInsetsCompat.Type.ime()).bottom)
      insets
    }
  }

  /** 앱이 이미 떠 있을 때 오브·퀵타일이 다시 열면(intent) 그 신호를 읽는다. */
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    readIntent(intent)
  }
}

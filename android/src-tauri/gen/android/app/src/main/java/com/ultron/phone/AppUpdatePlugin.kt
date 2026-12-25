package com.ultron.phone

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.core.content.FileProvider
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL

@InvokeArg
class UpdateArgs {
    var url: String = ""
    var fileName: String = ""
    var onProgress: Channel? = null
}

/**
 * 원탭 인앱 업데이트 (Tauri 플러그인 `ultronupdate`).
 *
 * 브라우저로 GitHub Actions 페이지를 여는 대신, 앱 안에서 새 APK 를 내려받아
 * 안드로이드 시스템 설치 창을 바로 열어 준다.
 *
 * - status: 지금 "알 수 없는 앱 설치 허용"(REQUEST_INSTALL_PACKAGES → canRequestPackageInstalls) 상태.
 * - downloadAndInstall(url, fileName, onProgress):
 *     1) 주소는 공개 릴리스의 .apk 만 허용한다(AppUpdateRules — github.com/tenhsy-max/grum-jarvis/releases/download/<태그>/<파일>.apk).
 *     2) 허용 권한이 없으면 설정(ACTION_MANAGE_UNKNOWN_APP_SOURCES)을 열고 needPermission=true 로 답한다.
 *     3) cacheDir/update/ 로 내려받으며 진행률(downloaded/total/percent)을 채널로 보낸다.
 *     4) 다 받으면 FileProvider Uri + ACTION_VIEW(application/vnd.android.package-archive, FLAG_GRANT_READ_URI_PERMISSION)로
 *        시스템 설치 창을 연다. (설치 버튼은 사용자가 누른다 — 앱이 몰래 설치하지 않는다)
 *
 * 키·토큰은 쓰지 않는다: 공개 릴리스 주소만 읽는다.
 */
@TauriPlugin
class AppUpdatePlugin(private val activity: Activity) : Plugin(activity) {
    private val ui = Handler(Looper.getMainLooper())
    private var busy = false

    private fun canInstall(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.O || activity.packageManager.canRequestPackageInstalls()

    private fun statusObject() = JSObject().apply {
        put("canInstall", canInstall())
        put("busy", busy)
        put("supported", true)
        put("android", Build.VERSION.SDK_INT)
    }

    @Command
    fun status(invoke: Invoke) = invoke.resolve(statusObject())

    @Command
    fun downloadAndInstall(invoke: Invoke) {
        val args = invoke.parseArgs(UpdateArgs::class.java)
        val url = args.url.trim()
        if (!AppUpdateRules.isAllowedApkUrl(url)) {
            return invoke.resolve(JSObject().apply {
                put("ok", false)
                put("error", AppUpdateRules.badUrlText())
            })
        }
        if (busy) {
            return invoke.resolve(JSObject().apply {
                put("ok", false)
                put("error", AppUpdateRules.startingText())
            })
        }
        if (!canInstall()) {
            openInstallPermission()
            return invoke.resolve(JSObject().apply {
                put("ok", false)
                put("needPermission", true)
                put("error", AppUpdateRules.installPermissionText())
            })
        }
        val name = AppUpdateRules.safeFileName(args.fileName.ifBlank { AppUpdateRules.fileNameFromUrl(url) ?: "" })
        busy = true
        Thread({
            val result = runCatching { download(url, name, args.onProgress) }
                .getOrElse { e -> DownloadResult(null, if (e is SocketTimeoutException) AppUpdateRules.timeoutText() else AppUpdateRules.networkErrorText()) }
            ui.post {
                busy = false
                val res = JSObject()
                val file = result.file
                if (file == null || result.error != null) {
                    res.put("ok", false)
                    res.put("error", result.error ?: "업데이트를 내려받지 못했어요. 다시 해 보세요.")
                    invoke.resolve(res)
                    return@post
                }
                val installErr = installApk(file)
                if (installErr == null) {
                    res.put("ok", true)
                    res.put("bytes", file.length())
                } else {
                    res.put("ok", false)
                    res.put("error", installErr)
                    res.put("needPermission", installErr == AppUpdateRules.installPermissionText())
                }
                invoke.resolve(res)
            }
        }, "grum-app-update").start()
    }

    private data class DownloadResult(val file: File?, val error: String?)

    /** 공개 릴리스 APK 한 개를 cacheDir/update/ 로 내려받는다. (작업 스레드) */
    private fun download(url: String, name: String, onProgress: Channel?): DownloadResult {
        var conn: HttpURLConnection? = null
        return try {
            val dir = File(activity.cacheDir, "update").apply { mkdirs() }
            // 전에 받다 만 apk 가 쌓이지 않게 정리한다.
            dir.listFiles { f -> f.name.endsWith(".apk") }?.forEach { runCatching { it.delete() } }
            val out = File(dir, name)
            conn = (URL(url).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = true // GitHub releases → objects.githubusercontent.com (https→https)
                connectTimeout = 15_000
                readTimeout = 60_000
                setRequestProperty("Accept", "application/octet-stream")
                setRequestProperty("User-Agent", "grum-jarvis-update")
            }
            val code = conn.responseCode
            if (code !in 200..299) {
                return DownloadResult(null, AppUpdateRules.downloadErrorText(code))
            }
            val total = conn.contentLengthLong
            if (total > AppUpdateRules.MAX_APK_BYTES) {
                return DownloadResult(null, AppUpdateRules.tooBigText())
            }
            var got = 0L
            var lastPct = -2
            var lastSent = 0L
            conn.inputStream.use { input ->
                out.outputStream().use { fos ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        fos.write(buf, 0, n)
                        got += n
                        if (got > AppUpdateRules.MAX_APK_BYTES) return DownloadResult(null, AppUpdateRules.tooBigText())
                        val pct = AppUpdateRules.progressPercent(got, total)
                        val now = System.currentTimeMillis()
                        if (pct != lastPct && (pct < 0 || now - lastSent >= 180L || pct == 100)) {
                            lastPct = pct
                            lastSent = now
                            runCatching {
                                onProgress?.send(JSObject().apply {
                                    put("downloaded", got)
                                    put("total", total)
                                    put("percent", pct)
                                })
                            }
                        }
                    }
                }
            }
            if (got <= 0L) {
                runCatching { out.delete() }
                return DownloadResult(null, AppUpdateRules.emptyFileText())
            }
            DownloadResult(out, null)
        } catch (e: SocketTimeoutException) {
            DownloadResult(null, AppUpdateRules.timeoutText())
        } catch (_: Exception) {
            DownloadResult(null, AppUpdateRules.networkErrorText())
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    /** FileProvider Uri 로 시스템 설치 창을 연다. 문제가 있으면 한글 오류, 설치 창을 열었으면 null. (메인 스레드) */
    private fun installApk(file: File): String? {
        if (!canInstall()) {
            openInstallPermission()
            return AppUpdateRules.installPermissionText()
        }
        return try {
            val uri: Uri = FileProvider.getUriForFile(activity, activity.packageName + ".fileprovider", file)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            null
        } catch (e: Exception) {
            "설치 창을 열지 못했어요: ${e.message ?: "알 수 없는 오류"}"
        }
    }

    /** "알 수 없는 앱 설치 허용" 설정 화면. 켜고 돌아와 [지금 업데이트]를 다시 누르면 설치 창이 열린다. */
    private fun openInstallPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        runCatching {
            val i = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            activity.startActivity(i)
        }
    }
}

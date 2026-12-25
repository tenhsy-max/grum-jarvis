package com.ultron.phone

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * 바탕화면 오브의 실시간 풀이(LiveScreenOverlay)가 쓰는 구름(clover) 연결 정보.
 *
 * 앱(WebView)이 설정을 저장할 때 플러그인(plugin:ultronscreen|cloverSync)으로 넘겨받아
 * 앱 내부 전용 SharedPreferences(MODE_PRIVATE, "grum_live")에 둔다.
 *  - 주소(base)·모델은 그대로,
 *  - 열쇠(gk_...)는 같은 파일에 Android Keystore(AES-256-GCM)로 암호문과 IV 만 저장한다.
 * 열쇠 값은 로그·화면·플러그인 응답 어디에도 내보내지 않는다.
 */
object LiveCloverStore {
    private const val PREFS = "grum_live"
    private const val K_BASE = "clover_base"
    private const val K_MODEL = "clover_model"
    private const val K_IV = "clover_key_iv"
    private const val K_CT = "clover_key_ct"
    private const val ALIAS = "com.ultron.phone.clover_live"

    data class Config(val base: String, val model: String, val key: String)

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /**
     * 앱 설정의 구름 주소·열쇠·모델을 저장한다.
     * url 이 비었거나 https 주소가 아니면 저장된 것을 모두 비우고 false.
     * key 가 비면 열쇠만 지운다(주소는 유지 → "열쇠를 넣어 주세요" 안내).
     */
    fun save(context: Context, url: String?, key: String?, model: String?): Boolean {
        val base = LiveSolve.normalizeBase(url)
        val p = prefs(context)
        if (base == null) {
            p.edit().clear().commit()
            return false
        }
        val k = key?.trim().orEmpty()
        val ed = p.edit().putString(K_BASE, base).putString(K_MODEL, LiveSolve.modelOr(model))
        if (k.isEmpty()) {
            ed.remove(K_IV).remove(K_CT)
        } else {
            val sealed = runCatching { seal(k) }.getOrNull()
            if (sealed == null) ed.remove(K_IV).remove(K_CT)
            else ed.putString(K_IV, sealed.first).putString(K_CT, sealed.second)
        }
        return ed.commit()
    }

    /** 저장된 구름 연결. 주소가 없으면 null. 열쇠 복호화에 실패하면 key 가 빈 문자열. */
    fun load(context: Context): Config? {
        val p = prefs(context)
        val base = LiveSolve.normalizeBase(p.getString(K_BASE, null)) ?: return null
        val key = runCatching { openKey(context) }.getOrDefault("")
        return Config(base, LiveSolve.modelOr(p.getString(K_MODEL, null)), key)
    }

    fun hasKey(context: Context): Boolean = load(context)?.key?.isNotBlank() == true
    fun base(context: Context): String = prefs(context).getString(K_BASE, null) ?: ""
    fun model(context: Context): String = LiveSolve.modelOr(prefs(context).getString(K_MODEL, null))

    private fun openKey(context: Context): String {
        val p = prefs(context)
        val iv = p.getString(K_IV, null)
        val ct = p.getString(K_CT, null)
        if (iv.isNullOrEmpty() || ct.isNullOrEmpty()) return ""
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, secret(), GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
        return String(cipher.doFinal(Base64.decode(ct, Base64.NO_WRAP)), Charsets.UTF_8)
    }

    private fun seal(plain: String): Pair<String, String> {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, secret())
        val ct = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(cipher.iv, Base64.NO_WRAP) to Base64.encodeToString(ct, Base64.NO_WRAP)
    }

    private fun secret(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }
}

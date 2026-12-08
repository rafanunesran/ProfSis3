package com.profsis3.sed.webview

import android.app.Activity
import android.content.Intent
import android.webkit.JavascriptInterface
import com.profsis3.sed.BuildConfig
import com.profsis3.sed.salafuturo.SalaFuturoActivity
import com.profsis3.sed.update.UpdateChecker

/**
 * Ponte entre o site e o app, exposta na WebView como `window.EdiProfApp`.
 * Serve para o botão "Verificar atualização" do próprio site (ver index.html, instalarApp)
 * e para o teste de login da Sala do Futuro no app (Perfil > Robô). Não lê nem envia
 * dados da pessoa.
 */
class AppBridge(private val activity: Activity) {

    @JavascriptInterface
    fun versao(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun verificarAtualizacao() {
        activity.runOnUiThread { UpdateChecker.checkForUpdate(activity, manual = true) }
    }

    /** Abre a tela de teste de login da Sala do Futuro (SalaFuturoActivity). */
    @JavascriptInterface
    fun abrirSalaFuturo() {
        activity.runOnUiThread { activity.startActivity(Intent(activity, SalaFuturoActivity::class.java)) }
    }

    /** Resultado do teste de login, em JSON (ver SalaFuturoActivity.estado). */
    @JavascriptInterface
    fun estadoSalaFuturo(): String = SalaFuturoActivity.estado(activity)

    /** Mapas de tela da Sala do Futuro esperando envio ao EdiProf (lista JSON). */
    @JavascriptInterface
    fun mapasSalaFuturo(): String = SalaFuturoActivity.mapas(activity)

    /** O EdiProf avisa quais mapas (lista de mapeadoEm) já foram gravados no banco. */
    @JavascriptInterface
    fun confirmarMapasSalaFuturo(enviados: String) = SalaFuturoActivity.confirmarMapas(activity, enviados)
}

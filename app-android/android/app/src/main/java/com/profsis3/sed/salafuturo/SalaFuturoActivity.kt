package com.profsis3.sed.salafuturo

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import com.profsis3.sed.webview.ProfSisWebViewClient
import org.json.JSONObject

/**
 * Etapa 1 do plano "robô no app": só TESTA se o gov.br aceita o login da Sala do Futuro
 * dentro do app. É uma WebView comum, com o navegador padrão do Android: o professor entra
 * com o gov.br e resolve o captcha ele mesmo. Esta tela NÃO preenche nada, NÃO injeta
 * script de lançamento e NÃO disfarça o navegador. Só observa, pelo endereço da página, se o
 * login terminou, e guarda o resultado (com data) para o EdiProf mostrar no Perfil.
 */
class SalaFuturoActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var status: TextView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        status = TextView(this).apply {
            text = "Entre com o gov.br. Esta tela só testa o login; nada é lançado."
            setTextColor(Color.WHITE)
            textSize = 14f
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        val fechar = Button(this).apply {
            text = "Fechar"
            setOnClickListener { finish() }
        }
        val barra = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#2F855A"))
            setPadding(24, 12, 12, 12)
            addView(status)
            addView(fechar)
        }

        webView = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
            settings.javaScriptEnabled = true // a Sala do Futuro e o gov.br precisam de JS
            settings.domStorageEnabled = true
            webChromeClient = WebChromeClient()
            webViewClient = ProfSisWebViewClient(onPageFinishedExtra = { v, url -> conferir(v, url) })
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(barra)
            addView(webView)
        })

        registrar(this, "aberto", "")
        if (savedInstanceState == null) webView.loadUrl(INICIO)
    }

    /** Login concluído = de volta à Sala do Futuro, fora das telas de login, sem campo de senha. */
    private fun conferir(v: WebView, url: String) {
        val host = android.net.Uri.parse(url).host ?: ""
        if (!host.contains(DOMINIO) || url.lowercase().contains("login")) {
            if (host.contains("gov.br") && !host.contains(DOMINIO)) status.text = "Tela do gov.br: entre e resolva o captcha."
            return
        }
        v.evaluateJavascript("!!document.querySelector('input[type=password]')") { temSenha ->
            if (temSenha == "false") {
                status.text = "✅ Login aceito! Pode fechar esta tela."
                registrar(this, "logado", host)
            }
        }
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }

    companion object {
        const val INICIO = "https://saladofuturoprofessor.educacao.sp.gov.br/"
        private const val DOMINIO = "saladofuturoprofessor.educacao.sp.gov.br"
        private const val PREFS = "sala_futuro_teste"

        private fun registrar(ctx: Context, estado: String, host: String) {
            val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            // "aberto" não apaga um "logado" anterior: só registra a tentativa.
            val editor = prefs.edit()
            editor.putString("ultimo_evento", estado)
            editor.putLong("ultimo_evento_em", System.currentTimeMillis())
            if (estado == "logado") {
                editor.putLong("logado_em", System.currentTimeMillis())
                editor.putString("host", host)
            }
            editor.apply()
        }

        /** JSON para o EdiProf: {logadoEm, ultimoEvento, ultimoEventoEm} (milissegundos). */
        fun estado(ctx: Context): String {
            val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            return JSONObject()
                .put("logadoEm", p.getLong("logado_em", 0))
                .put("ultimoEvento", p.getString("ultimo_evento", "") ?: "")
                .put("ultimoEventoEm", p.getLong("ultimo_evento_em", 0))
                .toString()
        }
    }
}

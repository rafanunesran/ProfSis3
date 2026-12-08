package com.profsis3.sed.salafuturo

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Context
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.os.Message
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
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

    // Login só conta depois de passar pela tela do gov.br e voltar para a Sala do Futuro.
    // (Sem isso, a página inicial da Sala do Futuro, antes do login, contava como "logado".)
    private var passouPeloGovBr = false
    private val erros = ArrayDeque<String>()
    private var ultimaUrl = ""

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
        val recarregar = Button(this).apply {
            text = "↻"
            setOnClickListener { webView.reload() }
        }
        val info = Button(this).apply {
            text = "?"
            setOnClickListener { mostrarDiagnostico() }
        }
        val barra = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#2F855A"))
            setPadding(24, 12, 12, 12)
            addView(status)
            addView(info)
            addView(recarregar)
            addView(fechar)
        }

        webView = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
            settings.javaScriptEnabled = true // a Sala do Futuro e o gov.br precisam de JS
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            // O login pode abrir o gov.br em "nova janela": aqui ela abre nesta mesma tela.
            settings.javaScriptCanOpenWindowsAutomatically = true
            settings.setSupportMultipleWindows(true)
            webChromeClient = object : WebChromeClient() {
                override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
                    val temporaria = WebView(view.context)
                    temporaria.webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(v: WebView, req: WebResourceRequest): Boolean {
                            webView.loadUrl(req.url.toString())
                            v.destroy()
                            return true
                        }
                    }
                    (resultMsg.obj as WebView.WebViewTransport).webView = temporaria
                    resultMsg.sendToTarget()
                    return true
                }

                override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                    if (m.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                        erros.addLast(m.message().take(200))
                        while (erros.size > 6) erros.removeFirst()
                    }
                    return false
                }
            }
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
        ultimaUrl = url
        val host = android.net.Uri.parse(url).host ?: ""
        if (host.contains("acesso.gov.br")) {
            passouPeloGovBr = true
            status.text = "Tela do gov.br: entre e resolva o captcha."
            return
        }
        if (!host.contains(DOMINIO) || url.lowercase().contains("login") || !passouPeloGovBr) {
            if (host.contains(DOMINIO)) status.text = "Sala do Futuro aberta. Toque em Entrar/Acessar (ou no menu ⋮) para ir ao gov.br."
            return
        }
        v.evaluateJavascript("!!document.querySelector('input[type=password]')") { temSenha ->
            if (temSenha == "false") {
                status.text = "✅ Login aceito! Pode fechar esta tela."
                registrar(this, "logado", host)
            }
        }
    }

    private fun mostrarDiagnostico() {
        val texto = "Endereço: $ultimaUrl\n\nPassou pelo gov.br: ${if (passouPeloGovBr) "sim" else "não"}\n\n" +
            "Erros da página:\n" + (if (erros.isEmpty()) "(nenhum)" else erros.joinToString("\n• ", "• ")) +
            "\n\nNavegador: " + webView.settings.userAgentString
        AlertDialog.Builder(this).setTitle("Diagnóstico").setMessage(texto).setPositiveButton("OK", null).show()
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
        private const val PREFS = "sala_futuro_teste2" // v1 tinha um falso "login aceito"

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

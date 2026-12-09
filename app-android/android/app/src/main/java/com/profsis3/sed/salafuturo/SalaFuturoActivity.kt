package com.profsis3.sed.salafuturo

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Context
import android.widget.Toast
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.os.Message
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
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
 * Sala do Futuro dentro do app. É uma WebView comum, com o navegador padrão do Android: o
 * professor entra com o gov.br e resolve o captcha ele mesmo (o app não disfarça o navegador).
 * Modo normal: só observa se o login terminou e oferece o botão Mapear (só leitura).
 * Os lançamentos NÃO rodam aqui: rodam em segundo plano (RoboServico), com a sessão aberta
 * nesta tela. Depois do login, se há aulas pendentes, esta tela liga o RoboServico.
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
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            setPadding(24, 12, 24, 4)
        }
        val fechar = Button(this).apply {
            text = "Fechar"
            minWidth = 0; minimumWidth = 0; setPadding(28, 0, 28, 0)
            setOnClickListener { finish() }
        }
        val recarregar = Button(this).apply {
            text = "↻"
            minWidth = 0; minimumWidth = 0; setPadding(28, 0, 28, 0)
            setOnClickListener { webView.reload() }
        }
        val mapear = Button(this).apply {
            text = "Mapear"
            minWidth = 0; minimumWidth = 0; setPadding(28, 0, 28, 0)
            setOnClickListener { mapearTela() }
        }
        val info = Button(this).apply {
            text = "?"
            minWidth = 0; minimumWidth = 0; setPadding(28, 0, 28, 0)
            setOnClickListener { mostrarDiagnostico() }
        }
        // Texto numa linha própria e botões embaixo (com o texto ao lado dos botões, ele ficava
        // espremido, uma letra por linha, e a barra verde cobria a tela inteira).
        val botoes = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
            setPadding(12, 0, 12, 8)
            addView(mapear)
            addView(info)
            addView(recarregar)
            addView(fechar)
        }
        val barra = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#2F855A"))
            addView(status)
            addView(botoes)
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
        if (intent.hasExtra(EXTRA_COLA)) webView.addJavascriptInterface(PonteCola(), "RoboApp")

        val conteudo = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(barra)
            addView(webView)
        }
        val raiz = android.widget.FrameLayout(this).apply { addView(conteudo) }
        // Modo "digitar notas": janela flutuante com as notas na ordem da lista da Sala do
        // Futuro, só para o professor LER enquanto digita. O app abre sozinho a tela "Lançar
        // Nota" da atividade (só navega), mas não mexe nos campos de nota: a Sala do Futuro
        // recusa preenchimento automatizado.
        intent.getStringExtra(EXTRA_COLA)?.let { montarPainelCola(raiz, it) }
        setContentView(raiz)

        registrar(this, "aberto", "")
        // Aberta pelo robô ("pediu login"): vai direto ao Diário; se a sessão estiver ativa, o
        // robô recomeça sozinho logo que a página confirmar o login (ver conferir).
        if (intent.getBooleanExtra(EXTRA_CONTINUAR, false)) status.text = "🤖 O robô precisa da Sala do Futuro aberta. Se pedir, entre com o gov.br; depois ele continua sozinho."
        if (savedInstanceState == null) webView.loadUrl(
            if (intent.getBooleanExtra(EXTRA_CONTINUAR, false) || intent.hasExtra(EXTRA_COLA)) INICIO.trimEnd('/') + "/diario-classe__home" else INICIO)
    }

    /**
     * Painel de consulta das notas: título da atividade e uma linha por aluno ("Nº  NOME  NOTA"),
     * na ordem da Sala do Futuro. Tocar numa linha marca como digitada (✓, cinza). O botão do
     * título encolhe/abre o painel.
     */
    private var colaJson: JSONObject? = null
    private var colaAberta = false
    private var encolherJanelaCola: (() -> Unit)? = null

    private fun montarPainelCola(raiz: android.widget.FrameLayout, json: String) {
        val dados = try { JSONObject(json) } catch (e: Exception) { return }
        colaJson = dados
        val itens = dados.optJSONArray("itens") ?: return
        status.text = "✍️ Abrindo a tela de notas de \"" + dados.optString("atividade") + "\"… Se pedir, entre com o gov.br. Depois digite as notas da janela (a tecla → do teclado pula para o próximo aluno)."
        val dp = resources.displayMetrics.density
        val lista = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(6, 2, 6, 8) }
        for (i in 0 until itens.length()) {
            val o = itens.optJSONObject(i) ?: continue
            val num = if (o.isNull("numero")) "  " else o.optInt("numero").toString().padStart(2, '0')
            val nota = o.optString("nota", "").ifEmpty { "—" }
            val linha = TextView(this).apply {
                text = androidx.core.text.HtmlCompat.fromHtml("<font color='#718096'>$num</font> " + android.text.TextUtils.htmlEncode(o.optString("nome").split(" ").take(2).joinToString(" ")) + " <b><big>$nota</big></b>", androidx.core.text.HtmlCompat.FROM_HTML_MODE_LEGACY)
                textSize = 15f
                setTextColor(Color.BLACK)
                setPadding(6, 8, 6, 8)
                setBackgroundColor(if (i % 2 == 0) Color.parseColor("#F7FAFC") else Color.WHITE)
                var marcada = false
                setOnClickListener {
                    marcada = !marcada
                    alpha = if (marcada) 0.35f else 1f
                    paintFlags = if (marcada) paintFlags or android.graphics.Paint.STRIKE_THRU_TEXT_FLAG else paintFlags and android.graphics.Paint.STRIKE_THRU_TEXT_FLAG.inv()
                }
            }
            lista.addView(linha)
        }
        val rolagem = android.widget.ScrollView(this).apply {
            setBackgroundColor(Color.WHITE)
            addView(lista)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        }
        val tituloTxt = dados.optString("atividade")
        val cabeca = TextView(this).apply {
            text = "✥ $tituloTxt"
            textSize = 13f
            setTextColor(Color.WHITE)
            setPadding(14, 12, 8, 12)
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        val largura = (resources.displayMetrics.widthPixels * 0.46).toInt()
        val alturaAberta = (resources.displayMetrics.heightPixels * 0.5).toInt()
        val janela = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            elevation = 12 * dp
            setBackgroundColor(Color.WHITE)
            alpha = 0.95f
            layoutParams = android.widget.FrameLayout.LayoutParams(largura, alturaAberta, Gravity.END or Gravity.TOP).apply {
                topMargin = (110 * dp).toInt(); rightMargin = (4 * dp).toInt()
            }
        }
        val minimizar = Button(this).apply {
            text = "–"
            minWidth = 0; minimumWidth = 0; minHeight = 0; minimumHeight = 0
            setPadding(22, 4, 22, 4)
            setOnClickListener {
                val aberto = rolagem.visibility == android.view.View.VISIBLE
                rolagem.visibility = if (aberto) android.view.View.GONE else android.view.View.VISIBLE
                janela.layoutParams = (janela.layoutParams as android.widget.FrameLayout.LayoutParams).apply { height = if (aberto) ViewGroup.LayoutParams.WRAP_CONTENT else alturaAberta }
                text = if (aberto) "+" else "–"
            }
        }
        val barraJanela = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#2B6CB0"))
            addView(cabeca)
            addView(minimizar)
        }
        // Arrastar pela barra azul
        var x0 = 0f; var y0 = 0f; var tx0 = 0f; var ty0 = 0f
        cabeca.setOnTouchListener { _, ev ->
            when (ev.actionMasked) {
                android.view.MotionEvent.ACTION_DOWN -> { x0 = ev.rawX; y0 = ev.rawY; tx0 = janela.translationX; ty0 = janela.translationY }
                android.view.MotionEvent.ACTION_MOVE -> { janela.translationX = tx0 + ev.rawX - x0; janela.translationY = ty0 + ev.rawY - y0 }
            }
            true
        }
        encolherJanelaCola = { if (rolagem.visibility == android.view.View.VISIBLE) minimizar.performClick() }
        janela.addView(barraJanela)
        janela.addView(rolagem)
        raiz.addView(janela)
    }

    /** No modo "digitar notas", leva a Sala do Futuro até a tela "Lançar Nota" da atividade. */
    private fun abrirTelaDasNotas(v: WebView) {
        val d = colaJson ?: return
        if (colaAberta || d.optString("turma").isEmpty()) return
        val script = try { assets.open("robo/sala-futuro-acoes.js").bufferedReader().use { it.readText() } } catch (e: Exception) { return }
        v.evaluateJavascript(script, null)
    }

    /**
     * Etiquetas ao lado de cada campo Nota (assets/robo/etiquetas-notas.js): só mostra a nota do
     * EdiProf alinhada pelo nome do estudante; não preenche nada.
     */
    private fun mostrarEtiquetas(v: WebView) {
        if (colaJson == null) return
        val script = try { assets.open("robo/etiquetas-notas.js").bufferedReader().use { it.readText() } } catch (e: Exception) { return }
        v.evaluateJavascript(script, null)
    }

    /** Ponte do script no modo "digitar notas": um pedido "abrir" e nada de aulas. */
    private inner class PonteCola {
        @JavascriptInterface fun tarefas(): String = "[]"
        @JavascriptInterface fun itensCola(): String = colaJson?.optJSONArray("itens")?.toString() ?: "[]"
        @JavascriptInterface fun parado(): Boolean = colaAberta
        @JavascriptInterface fun notas(): String {
            val d = colaJson ?: return "[]"
            if (colaAberta) return "[]"
            val pedido = JSONObject()
                .put("id", "abrir").put("tipo", "abrir")
                .put("turma", d.optString("turmaNome")).put("disciplina", d.optString("disciplina"))
                .put("bimestre", d.optInt("bimestre"))
                .put("atividades", org.json.JSONArray().put(JSONObject().put("nome", d.optString("atividade")).put("cadastrada", true)))
            return org.json.JSONArray().put(pedido).toString()
        }
        @JavascriptInterface fun log(texto: String) { RoboSalaFuturo.log(this@SalaFuturoActivity, "[✍️] $texto") }
        @JavascriptInterface fun diagnostico(texto: String) = RoboSalaFuturo.diagnostico(this@SalaFuturoActivity, texto)
        @JavascriptInterface fun marcarNotas(id: String, indice: Int, campo: String) {}
        @JavascriptInterface fun concluirNotas(id: String, resultado: String) {
            colaAberta = true
            val ok = try { JSONObject(resultado).optBoolean("ok", true) } catch (e: Exception) { true }
            runOnUiThread {
                if (ok) { mostrarEtiquetas(webView); encolherJanelaCola?.invoke() }
                status.text = if (ok) "✍️ Pronto: a nota de cada estudante está ao lado do campo dele. A tecla → do teclado pula para o próximo. No fim, toque em Salvar Notas."
                else "Não consegui abrir a tela sozinho. Abra Avaliação › Notas e Edição › atividade › Lançar Nota."
            }
        }
        @JavascriptInterface fun concluir(id: String, parte: String) {}
        @JavascriptInterface fun falhou(id: String, parte: String, motivo: String) {}
        @JavascriptInterface fun terminou(resumo: String) {}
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
        if (!host.contains(DOMINIO) || url.lowercase().contains("login")) return
        if (colaJson != null) mostrarEtiquetas(v)
        // Logado = área interna da Sala do Futuro: tem o link "Sair" do menu e nenhum campo de
        // senha. (A página inicial antes do login não tem o "Sair"; foi ela que deu o falso
        // "login aceito" da 1ª versão.) Sessão ainda válida também conta, sem passar pelo gov.br.
        checarLogin(v, host, 0)
    }

    /** Confere o login; a página pode demorar a montar, então tenta de novo até 6 vezes (18 s). */
    private fun checarLogin(v: WebView, host: String, tentativa: Int) {
        v.evaluateJavascript("!!document.querySelector('a.nav-link[class*=sair]') && !document.querySelector('input[type=password]')") { dentro ->
            if (dentro != "true" && tentativa < 6 && !isFinishing) {
                v.postDelayed({ if (!isFinishing) checarLogin(v, host, tentativa + 1) }, 3000)
                return@evaluateJavascript
            }
            if (dentro == "true") {
                registrar(this, "logado", host)
                if (colaJson != null) {
                    // Modo "digitar notas": não liga o robô (seriam duas sessões); só navega.
                    abrirTelaDasNotas(v)
                    return@evaluateJavascript
                }
                if (RoboSalaFuturo.temTrabalho(this) && !RoboSalaFuturo.parado(this)) {
                    status.text = "✅ Logado. O robô começou em segundo plano (veja a notificação). Pode fechar esta tela."
                    RoboServico.iniciar(this)
                    // Aberta pelo robô: fecha sozinha, para não ficar com duas sessões abertas.
                    if (intent.getBooleanExtra(EXTRA_CONTINUAR, false)) v.postDelayed({ if (!isFinishing) finish() }, 1500)
                } else status.text = "✅ Login aceito! Pode fechar esta tela."
            } else if (!passouPeloGovBr) {
                status.text = "Sala do Futuro aberta. Toque em Entrar/Acessar (ou no menu ⋮) para ir ao gov.br."
            }
        }
    }

    /**
     * Modo mapear (só leitura): lista os campos, botões e links visíveis da tela atual da Sala do
     * Futuro, para calibrar a automação. Não clica nem salva nada na Sala do Futuro. Nomes de
     * estudantes, e-mails e números longos (RA) são trocados por marcadores antes de sair do
     * aparelho. O mapa fica numa fila e o EdiProf o envia ao banco quando a tela principal volta
     * (AppBridge.mapasSalaFuturo / confirmarMapasSalaFuturo).
     */
    private fun mapearTela() {
        webView.evaluateJavascript(JS_MAPEAR) { json ->
            val texto = try { org.json.JSONTokener(json).nextValue().toString() } catch (e: Exception) { "" }
            if (texto.isBlank() || !texto.startsWith("{")) {
                Toast.makeText(this, "Não consegui ler esta tela.", Toast.LENGTH_SHORT).show()
                return@evaluateJavascript
            }
            guardarMapa(this, texto)
            Toast.makeText(this, "Tela mapeada. Será enviada ao EdiProf ao fechar esta tela.", Toast.LENGTH_LONG).show()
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
        // Só estrutura: tag, id, name, classes, tipo e um texto curto. Cartões e linhas de
        // estudante viram "(estudante)"; sequências de 6+ dígitos viram "#".
        private const val JS_MAPEAR = """
(function(){
  function limpa(t){ return (t||'').replace(/\s+/g,' ').trim().replace(/\d{6,}/g,'#').slice(0,50); }
  function nome(t, e){
    t = t.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g,'(e-mail)');
    var p = t.split(' ');
    if (p.length >= 2 && (p.length >= 3 || e.closest('table,li,ul,ol')) && /^[A-ZÀ-Ú' ]+$/.test(t) && t.length > 8) return '(nome)';
    if (p.length >= 3 && e.closest('table,li,ul,ol') && p.every(function(w){ return /^([A-ZÀ-Ú][a-zà-ú']+|d[aeo]s?|e)$/.test(w); })) return '(nome)';
    return t;
  }
  var sel = 'a,button,input,select,textarea,label,[role=button],[role=tab],[role=menuitem],[onclick],h1,h2,h3,h4,table,th,li,.card,[class*=card],[class*=aluno],[class*=estudante]';
  var vistos = {}, out = [];
  document.querySelectorAll(sel).forEach(function(e){
    if (out.length >= 700) return;
    var r = e.getBoundingClientRect(); if (!r.width || !r.height) return;
    var cls = (typeof e.className === 'string' ? e.className : '').trim().slice(0,80);
    var chave = e.tagName + '|' + cls + '|' + (e.getAttribute('name')||'');
    vistos[chave] = (vistos[chave]||0) + 1; if (vistos[chave] > 4) return;
    var pessoa = /aluno|estudante|student/i.test(cls) || !!e.closest('[class*=aluno],[class*=estudante]');
    out.push({tag:e.tagName.toLowerCase(), id:e.id||'', name:e.getAttribute('name')||'', type:e.getAttribute('type')||'',
      classe:cls, texto: pessoa ? '(estudante)' : /^(TABLE|UL|OL)$/.test(e.tagName) ? '(itens: ' + e.querySelectorAll('tr,li').length + ')' : nome(limpa(e.innerText||e.value||e.getAttribute('aria-label')||e.getAttribute('placeholder')), e),
      href:(e.getAttribute('href')||'').slice(0,120), checked: e.type==='checkbox' ? e.checked : undefined,
      repete: undefined});
  });
  var frames = Array.prototype.map.call(document.querySelectorAll('iframe'), function(f){ return (f.src||'').slice(0,150); });
  return JSON.stringify({url: location.href.replace(/\d{6,}/g,'#'), titulo: document.title, quadros: frames, contagem: vistos, elementos: out});
})()"""

        const val EXTRA_CONTINUAR = "continuar"
        const val EXTRA_COLA = "cola_notas"
        const val INICIO = "https://saladofuturoprofessor.educacao.sp.gov.br/"
        private const val DOMINIO = "saladofuturoprofessor.educacao.sp.gov.br"
        private const val PREFS = "sala_futuro_teste2" // v1 tinha um falso "login aceito"

        private const val MAPAS = "sala_futuro_mapas"

        private fun guardarMapa(ctx: Context, texto: String) {
            val p = ctx.getSharedPreferences(MAPAS, Context.MODE_PRIVATE)
            val fila = try { org.json.JSONArray(p.getString("fila", "[]")) } catch (e: Exception) { org.json.JSONArray() }
            val item = JSONObject(texto).put("mapeadoEm", System.currentTimeMillis())
            fila.put(item)
            while (fila.length() > 10) fila.remove(0)
            p.edit().putString("fila", fila.toString()).apply()
        }

        /** Mapas ainda não enviados, em JSON (lista). */
        fun mapas(ctx: Context): String =
            ctx.getSharedPreferences(MAPAS, Context.MODE_PRIVATE).getString("fila", "[]") ?: "[]"

        /** Tira da fila os mapas já gravados no EdiProf (pelo mapeadoEm). */
        fun confirmarMapas(ctx: Context, enviados: String) {
            val p = ctx.getSharedPreferences(MAPAS, Context.MODE_PRIVATE)
            val ok = try { org.json.JSONArray(enviados) } catch (e: Exception) { return }
            val feitos = HashSet<Long>()
            for (i in 0 until ok.length()) feitos.add(ok.optLong(i))
            val fila = try { org.json.JSONArray(p.getString("fila", "[]")) } catch (e: Exception) { org.json.JSONArray() }
            val resto = org.json.JSONArray()
            for (i in 0 until fila.length()) {
                val m = fila.optJSONObject(i) ?: continue
                if (!feitos.contains(m.optLong("mapeadoEm"))) resto.put(m)
            }
            p.edit().putString("fila", resto.toString()).apply()
        }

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

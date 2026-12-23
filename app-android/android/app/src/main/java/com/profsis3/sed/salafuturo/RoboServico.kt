package com.profsis3.sed.salafuturo

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.profsis3.sed.webview.ProfSisWebViewClient

/**
 * Robô da Sala do Futuro em SEGUNDO PLANO: um serviço com notificação fixa ("lançando...")
 * que abre a Sala do Futuro numa WebView invisível, com a mesma sessão (cookies) do login feito
 * na SalaFuturoActivity, e roda assets/robo/sala-futuro-acoes.js. O professor pode usar outros
 * apps ou bloquear o celular. Se a Sala do Futuro pedir login, o serviço para e a notificação
 * pede para entrar (abre a SalaFuturoActivity); depois do login o robô recomeça sozinho.
 * Chave de parada: botão "Parar" na notificação. Sem tempo máximo por rodada (o pente fino de
 * várias turmas passa de 20 min). Travou (SEM_AVANCO_MS sem passo novo)? Recarrega a página e
 * depois recria a WebView, continuando de onde parou; se nada disso adiantar, encerra e agenda
 * outra rodada sozinha (RoboSalaFuturo.agendarRetomada).
 */
class RoboServico : Service() {

    private var webView: WebView? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private val handler = Handler(Looper.getMainLooper())
    private var injetado = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACAO_CANCELAR) {
            // Cancelar (painel): para só esta rodada; o robô segue ativo para os próximos disparos.
            if (!rodando) return START_NOT_STICKY
            RoboSalaFuturo.parar(this, true)
            encerrar("⏹ Rodada cancelada pelo professor. O robô continua ativo para as próximas aulas.")
            return START_NOT_STICKY
        }
        if (intent?.action == ACAO_PARAR) {
            RoboSalaFuturo.parar(this, true)
            RoboSalaFuturo.log(this, "Parado pelo professor (notificação).")
            encerrar("⛔ Robô parado.")
            return START_NOT_STICKY
        }
        iniciarPrimeiroPlano("Conferindo os outros aparelhos…")
        // Já rodando: o pedido novo entra na fila desta rodada. Se a preparação ficou presa
        // (rede sem resposta) por mais de 90 s, recomeça em vez de ignorar o pedido.
        if (preparando && System.currentTimeMillis() - preparandoDesde > 90_000) {
            RoboSalaFuturo.log(this, "Preparação anterior travou; recomeçando.")
            preparando = false
        }
        if (webView != null || preparando) {
            RoboSalaFuturo.log(this, "Robô já está rodando neste aparelho; o pedido novo entra nesta rodada.")
            if (webView != null && soNotas) assumirAulas()
            return START_NOT_STICKY
        }
        RoboSalaFuturo.parar(this, false)
        if (RoboSalaFuturo.pausado(this)) { encerrar("⏸ Robô pausado. Retome no painel do robô (Perfil do EdiProf)."); return START_NOT_STICKY }
        rodando = true
        preparando = true
        preparandoDesde = System.currentTimeMillis()
        // Antes de abrir a Sala do Futuro: traz o que os outros aparelhos já lançaram e pega a
        // vez (trava na nuvem). Rede fora da thread principal.
        val app = applicationContext
        Thread {
            try { RoboScript.atualizar(app) } catch (e: Exception) { }
            try { RoboSync.sincronizarFeitos(app) } catch (e: Exception) { }
            // Aulas (chamada/registro): um aparelho por vez, pela trava. Pedidos de notas: são
            // de quem pediu, rodam neste aparelho mesmo com o outro lançando aulas (pedido de 10/12).
            val temNotas = RoboSalaFuturo.notasPendentes(app).length() > 0
            val outro = RoboSync.outroLanca(app)
            val temAulas = RoboSalaFuturo.pendentes(app).length() > 0
            if (outro != null && temAulas) RoboSalaFuturo.log(app, "As aulas estão com o aparelho $outro (escolhido no painel do robô). Este só acompanha.")
            val vez = if (temAulas && outro == null) (try { RoboSync.pegarTrava(app) } catch (e: Exception) { RoboSync.Vez.SemSync(e.javaClass.simpleName) }) else null
            handler.post { preparando = false; comecar(vez, temNotas) }
        }.start()
        return START_NOT_STICKY
    }

    private var preparando = false
    private var preparandoDesde = 0L
    private var temTrava = false
    /** Rodada só de pedidos de notas (as aulas estão com outro aparelho): o script não vê aulas. */
    @Volatile private var soNotas = false

    private var pegandoVez = false
    /** Rodada que começou só com pedidos de notas e chegou uma aula (professor salvou a chamada):
     *  pega a vez agora e o script passa a ver as aulas, sem esperar os pedidos acabarem. */
    private fun assumirAulas() {
        if (pegandoVez) return
        pegandoVez = true
        val app = applicationContext
        Thread {
            val vez: RoboSync.Vez? = if (RoboSync.outroLanca(app) != null) null else {
                try { RoboSync.sincronizarFeitos(app) } catch (e: Exception) { }
                if (RoboSalaFuturo.pendentes(app).length() == 0) null
                else try { RoboSync.pegarTrava(app) } catch (e: Exception) { RoboSync.Vez.SemSync(e.javaClass.simpleName) }
            }
            handler.post {
                pegandoVez = false
                if (!rodando || !soNotas) return@post
                when (vez) {
                    null -> { }
                    is RoboSync.Vez.Ocupada -> RoboSalaFuturo.esperarOutro(this, vez.nome, vez.ate + 30_000)
                    is RoboSync.Vez.SemSync -> { soNotas = false }
                    is RoboSync.Vez.Minha -> {
                        temTrava = true
                        soNotas = false
                        RoboSalaFuturo.limparEspera(this)
                        handler.postDelayed(renovar, RoboSync.RENOVA_MS)
                    }
                }
            }
        }.start()
    }

    private fun comecar(vez: RoboSync.Vez?, temNotas: Boolean) {
        if (!rodando) return
        soNotas = false
        when (vez) {
            null -> { if (!temNotas) { encerrar(null); return }; soNotas = true }
            is RoboSync.Vez.Ocupada -> {
                val hora = java.text.SimpleDateFormat("HH:mm", java.util.Locale.US).format(java.util.Date(vez.ate + 30_000))
                RoboSalaFuturo.esperarOutro(this, vez.nome, vez.ate + 30_000)
                if (!temNotas) {
                    encerrar("⏳ O aparelho ${vez.nome} está lançando as aulas agora. Este espera e confere de novo às $hora; se o outro parar, este assume.")
                    return
                }
                RoboSalaFuturo.log(this, "O aparelho ${vez.nome} está lançando as aulas; este faz agora só os pedidos de notas.")
                soNotas = true
            }
            is RoboSync.Vez.SemSync -> RoboSalaFuturo.log(this, "Lançando sem conferir os outros aparelhos (${vez.motivo}). Abra o EdiProf neste aparelho para ligar a sincronização.")
            is RoboSync.Vez.Minha -> {
                temTrava = true
                if (vez.assumiuDe != null) {
                    val txt = "O robô no aparelho ${vez.assumiuDe} parou no meio da rodada; este aparelho (${RoboSync.nome(this)}) assumiu."
                    RoboSalaFuturo.log(this, "⚠️ $txt")
                    avisar("Robô: este aparelho assumiu", txt)
                }
            }
        }
        if (!soNotas) RoboSalaFuturo.limparEspera(this)
        val app = applicationContext
        Thread { try { RoboSync.situacao(app, if (soNotas) "🔄 Fazendo pedidos de notas" else "🔄 Lançando agora", true) } catch (e: Exception) { } }.start()
        if (temTrava) handler.postDelayed(renovar, RoboSync.RENOVA_MS)
        atualizar("Abrindo a Sala do Futuro…")
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ediprof:robo").apply { setReferenceCounted(false); acquire(VIGIA_MS * 3) }
        avancou()
        retomando = RoboSalaFuturo.ehRetomada(this)
        if (!retomando) RoboSalaFuturo.guardarEstadoScript(this, "")
        handler.postDelayed(vigia, VIGIA_MS)
        criarWebView()
    }

    /** A cada minuto: renova a trava, manda as marcas e a situação. Se outro tomou a vez, para. */
    private val renovar: Runnable = object : Runnable {
        override fun run() {
            if (!rodando) return
            val app = applicationContext
            val texto = ultimaAcao
            Thread {
                val ok = try { RoboSync.renovarTrava(app) } catch (e: Exception) { true }
                try { RoboSync.enviarFeitos(app); RoboSync.situacao(app, "🔄 Lançando: $texto", true) } catch (e: Exception) { }
                handler.post {
                    if (!ok) { temTrava = false; encerrar("Outro aparelho assumiu os lançamentos; este parou.") }
                    else if (rodando) handler.postDelayed(this, RoboSync.RENOVA_MS)
                }
            }.start()
        }
    }

    @Volatile private var ultimaAcao = ""
    /** Última vez que o script deu sinal (cada passo chama parado(); log, concluir, falhar). */
    @Volatile private var ultimoAvanco = 0L
    /** Recuperações seguidas sem o robô voltar a andar (zera a cada passo novo). */
    @Volatile private var recuperacoes = 0
    /** O script pode continuar pelo estado guardado no app (WebView recriada ou rodada de
     *  retomada). Numa rodada normal não: começa do zero, como sempre (falhas antigas não valem). */
    @Volatile private var retomando = false
    private fun avancou() { ultimoAvanco = System.currentTimeMillis(); recuperacoes = 0 }

    /** Sem tempo máximo (o limite fixo de 20 min cortava o pente fino). Parou de andar?
     *  1ª vez: recarrega a Sala do Futuro na mesma WebView (o script continua pelo estado
     *  guardado). 2ª e 3ª: recria a WebView (estado guardado no app). Depois: encerra e agenda
     *  outra rodada sozinha em 5 min. Pedido de 19/12: não travar nem simplesmente cortar. */
    private val vigia: Runnable = object : Runnable {
        override fun run() {
            if (!rodando) return
            val parado = System.currentTimeMillis() - ultimoAvanco
            if (parado > SEM_AVANCO_MS) {
                val min = SEM_AVANCO_MS / 60_000
                if (recuperacoes < MAX_RECUPERACOES) {
                    recuperacoes++
                    ultimoAvanco = System.currentTimeMillis()
                    val como = if (recuperacoes == 1) "recarregando a Sala do Futuro" else "reabrindo o navegador do robô"
                    RoboSalaFuturo.log(this@RoboServico, "↻ Robô sem resposta há $min min (\"$ultimaAcao\"); $como e continuando de onde parou ($recuperacoes/$MAX_RECUPERACOES).")
                    atualizar("↻ Retomando de onde parou ($recuperacoes/$MAX_RECUPERACOES)…")
                    if (recuperacoes == 1) webView?.loadUrl(SalaFuturoActivity.INICIO.trimEnd('/') + "/diario-classe__home")
                    else recriarWebView()
                } else {
                    val quando = RoboSalaFuturo.agendarRetomada(this@RoboServico, 5)
                    RoboSync.guardarErro(this@RoboServico, "Robô travado neste aparelho mesmo depois de recarregar $MAX_RECUPERACOES vezes")
                    if (quando > 0) {
                        val hora = java.text.SimpleDateFormat("HH:mm", java.util.Locale.US).format(java.util.Date(quando))
                        encerrar("O robô travou (\"$ultimaAcao\") e não voltou nem recarregando. Começa outra rodada sozinho às $hora, de onde parou.")
                    } else encerrar("O robô travou (\"$ultimaAcao\") de novo, já depois de 3 novas rodadas em 2 h. A Sala do Futuro pode estar fora do ar; o que faltou fica para a próxima aula ou o ▶ do painel.")
                    return
                }
            }
            try { wakeLock?.acquire(VIGIA_MS * 3) } catch (e: Exception) { }
            handler.postDelayed(this, VIGIA_MS)
        }
    }

    /** A página do robô caiu (falta de memória): reabre e continua de onde parou, até 3 vezes. */
    private fun aoCairPagina(v: WebView) {
        if (!rodando || webView !== v) return
        if (recuperacoes < MAX_RECUPERACOES) {
            recuperacoes++
            ultimoAvanco = System.currentTimeMillis()
            RoboSalaFuturo.log(this, "↻ A página do robô caiu (falta de memória?); reabrindo e continuando de onde parou ($recuperacoes/$MAX_RECUPERACOES).")
            recriarWebView()
        } else encerrar("A página do robô caiu várias vezes (falta de memória?). O que faltou fica para a próxima.")
    }

    /** Joga fora a WebView travada e abre outra (mesmos cookies; o estado do script vem do app). */
    private fun recriarWebView() {
        webView?.let { w -> try { w.evaluateJavascript("window.__roboSF=true;", null); w.stopLoading(); w.destroy() } catch (e: Exception) { } }
        webView = null
        injetado = false
        retomando = true
        geracao++
        recargas = 0
        criarWebView()
    }

    /** Notificação de cada chamada e registro, deu certo ou não (pedido do professor, 09/12). */
    private fun avisarParte(id: String, parte: String, motivo: String?) {
        val aula = RoboSalaFuturo.descreverAula(this, id)
        val nomeParte = if (parte == "chamada") "Chamada" else "Registro de aula"
        val titulo = if (motivo == null) "✅ $nomeParte lançado: $aula" else "❌ $nomeParte não lançado: $aula"
        val texto = motivo ?: "Lançado na Sala do Futuro pelo aparelho ${RoboSync.nome(this)}."
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(NotificationChannel(CANAL_RESULTADO, "Robô: resultado de cada lançamento", NotificationManager.IMPORTANCE_DEFAULT))
        nm.notify((id + parte).hashCode(), NotificationCompat.Builder(this, CANAL_RESULTADO)
            .setSmallIcon(if (motivo == null) android.R.drawable.stat_sys_upload_done else android.R.drawable.stat_notify_error)
            .setContentTitle(titulo).setContentText(texto)
            .setStyle(NotificationCompat.BigTextStyle().bigText(texto))
            .setAutoCancel(true).build())
    }

    private fun avisar(titulo: String, texto: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_AVISO, NotificationCompat.Builder(this, CANAL)
            .setSmallIcon(android.R.drawable.stat_notify_error)
            .setContentTitle(titulo).setContentText(texto)
            .setStyle(NotificationCompat.BigTextStyle().bigText(texto))
            .setAutoCancel(true).build())
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun criarWebView() {
        val v = WebView(this)
        v.settings.javaScriptEnabled = true
        v.settings.domStorageEnabled = true
        v.settings.databaseEnabled = true
        v.settings.useWideViewPort = true
        v.settings.loadWithOverviewMode = true
        v.settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        // Tamanho de tela de celular, para a página montar os elementos (sem janela, a WebView teria 0x0).
        v.layout(0, 0, 1080, 2200)
        v.addJavascriptInterface(Ponte(), "RoboApp")
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(v, true)
        v.webViewClient = ProfSisWebViewClient(onPageFinishedExtra = { w, url -> aoCarregar(w, url) },
            onRenderProcessGoneExtra = { handler.post { aoCairPagina(v) } })
        v.resumeTimers()
        v.onResume()
        webView = v
        v.loadUrl(SalaFuturoActivity.INICIO.trimEnd('/') + "/diario-classe__home")
    }

    // Confirmação de sessão. Antes, 3 checagens seguidas sem achar o menu (página ainda
    // montando, ou passagem rápida pelo login para renovar a sessão) já davam "pediu login" e o
    // robô parava com a sessão ainda válida. Agora: confere até 5 vezes (25 s) por página e
    // recarrega o Diário até 2 vezes antes de pedir login.
    private var geracao = 0
    private var recargas = 0

    private fun aoCarregar(v: WebView, url: String) {
        val host = android.net.Uri.parse(url).host ?: ""
        if (!host.contains("saladofuturoprofessor") && !host.contains("acesso.gov.br")) return
        val minha = ++geracao
        verificar(minha, 0)
    }

    private fun verificar(minha: Int, tentativa: Int) {
        val v = webView ?: return
        if (minha != geracao) return // outra página carregou depois; ela confere por conta própria
        val url = v.url ?: ""
        val host = android.net.Uri.parse(url).host ?: ""
        val js = "!!(document.querySelector('a.nav-link[class*=sair]') || document.querySelector('.card-diario-home, a.item, .card_aluno1, textarea[name=\"o.Descricao\"], .ui-datepicker-calendar'))" +
            " && !document.querySelector('input[type=password]')"
        val naoDaParaChecar = host.contains("acesso.gov.br") || url.lowercase().contains("login")
        val seguir: (String) -> Unit = { dentro ->
            if (minha == geracao) {
                if (dentro == "true" && !naoDaParaChecar) {
                    recargas = 0
                    val script = RoboScript.ler(this, "sala-futuro-acoes.js")
                    if (script == null) encerrar("Script do robô não encontrado no app.")
                    else {
                        if (!injetado) RoboSalaFuturo.log(this, "Robô em segundo plano: sessão da Sala do Futuro ativa.")
                        injetado = true
                        v.evaluateJavascript(script, null)
                    }
                } else if (tentativa < 5) {
                    handler.postDelayed({ verificar(minha, tentativa + 1) }, 5000)
                } else if (recargas < 2) {
                    recargas++
                    RoboSalaFuturo.log(this, "Sala do Futuro sem resposta; recarregando o Diário ($recargas/2).")
                    v.loadUrl(SalaFuturoActivity.INICIO.trimEnd('/') + "/diario-classe__home")
                } else pedirLogin()
            }
        }
        if (naoDaParaChecar) seguir("false") else v.evaluateJavascript(js) { seguir(it) }
    }

    private fun pedirLogin() {
        RoboSync.guardarErro(this, "A Sala do Futuro pediu login no aparelho ${RoboSync.nome(this)}")
        RoboSalaFuturo.log(this, "A Sala do Futuro pediu login. Abrindo a tela para entrar; depois o robô continua sozinho.")
        val abrir = Intent(this, SalaFuturoActivity::class.java)
            .putExtra(SalaFuturoActivity.EXTRA_CONTINUAR, true)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        // Abre a tela direto (o Android deixa quando o EdiProf está aberto); senão, a notificação.
        try { startActivity(abrir) } catch (e: Exception) { }
        val pi = PendingIntent.getActivity(this, 7311, abrir, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_LOGIN, NotificationCompat.Builder(this, CANAL)
            .setSmallIcon(android.R.drawable.stat_notify_error)
            .setContentTitle("Robô da Sala do Futuro: entre com o gov.br")
            .setContentText("Toque para abrir a Sala do Futuro; se já estiver logado, o robô continua sozinho.")
            .setContentIntent(pi).setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH).build())
        encerrar(null)
    }

    private fun iniciarPrimeiroPlano(texto: String) {
        val n = notificacao(texto)
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_RODANDO, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        else startForeground(NOTIF_RODANDO, n)
    }

    private fun notificacao(texto: String): Notification {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(NotificationChannel(CANAL, "Robô da Sala do Futuro", NotificationManager.IMPORTANCE_LOW))
        }
        val parar = PendingIntent.getService(this, 7312, Intent(this, RoboServico::class.java).setAction(ACAO_PARAR),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CANAL)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("Robô lançando na Sala do Futuro")
            .setContentText(texto)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(android.R.drawable.ic_delete, "⛔ Parar", parar)
            .build()
    }

    private fun atualizar(texto: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_RODANDO, notificacao(texto))
    }

    private fun encerrar(aviso: String?) {
        // Rodada só de notas: se há aula vencida esperando, confere de novo em 1 minuto.
        if (soNotas && RoboSalaFuturo.pendentes(this).length() > 0) RoboSalaFuturo.esperarOutro(this, "", System.currentTimeMillis() + 60_000)
        soNotas = false
        val estavaRodando = rodando
        rodando = false
        handler.removeCallbacksAndMessages(null)
        webView?.let { it.evaluateJavascript("window.__roboSF=true;", null); it.stopLoading(); it.destroy() }
        webView = null
        // Avisa os outros aparelhos: solta a vez, manda as marcas, a situação e o registro.
        if (estavaRodando) {
            val app = applicationContext
            val soltar = temTrava
            temTrava = false
            val texto = aviso
            Thread {
                try {
                    RoboSync.enviarFeitos(app)
                    if (soltar) RoboSync.soltarTrava(app)
                    val erro = RoboSync.ultimoErro(app)
                    RoboSync.situacao(app, (texto ?: if (RoboSalaFuturo.pausado(app)) "⏸ Pausado" else "🟢 Ativo"), false, erro)
                    RoboSync.enviarLog(app)
                } catch (e: Exception) { }
                RoboSync.perdeuTrava = false
            }.start()
        }
        CookieManager.getInstance().flush()
        try { wakeLock?.let { if (it.isHeld) it.release() } } catch (e: Exception) { }
        wakeLock = null
        if (aviso != null) {
            RoboSalaFuturo.log(this, aviso)
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(NOTIF_FIM, NotificationCompat.Builder(this, CANAL)
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setContentTitle("Robô da Sala do Futuro").setContentText(aviso)
                .setStyle(NotificationCompat.BigTextStyle().bigText(aviso))
                .setAutoCancel(true).build())
        }
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE) else @Suppress("DEPRECATION") stopForeground(true)
        stopSelf()
        RoboSalaFuturo.agendarProximo(this)
    }

    override fun onDestroy() {
        rodando = false
        handler.removeCallbacksAndMessages(null)
        webView?.destroy()
        webView = null
        try { wakeLock?.let { if (it.isHeld) it.release() } } catch (e: Exception) { }
        super.onDestroy()
    }

    /** Ponte do script (window.RoboApp). Chamadas chegam fora da thread principal. */
    private inner class Ponte {
        @JavascriptInterface fun tarefas(): String = if (soNotas) "[]" else RoboSalaFuturo.pendentes(this@RoboServico).toString()
        // Chamado a cada passo do script (3,5 s): sinal de que a página está viva. Não zera as
        // recuperações (só passo de verdade zera), para não ficar recarregando em ciclo.
        @JavascriptInterface fun parado(): Boolean { ultimoAvanco = System.currentTimeMillis(); return RoboSalaFuturo.parado(this@RoboServico) }
        @JavascriptInterface fun log(texto: String) {
            RoboSalaFuturo.log(this@RoboServico, texto)
            ultimaAcao = texto.take(150)
            // A linha de cada página nova não é passo de verdade (senão recarregar zeraria as recuperações).
            if (texto.startsWith("Robô ativo nesta página") || texto.startsWith("Continuando de onde")) ultimoAvanco = System.currentTimeMillis() else avancou()
            handler.post { atualizar(texto.take(120)) }
        }
        @JavascriptInterface fun concluir(id: String, parte: String) {
            RoboSalaFuturo.concluir(this@RoboServico, id, parte)
            avancou()
            avisarParte(id, parte, null)
        }
        @JavascriptInterface fun falhou(id: String, parte: String, motivo: String) {
            avisarParte(id, parte, motivo)
            avancou()
            RoboSalaFuturo.log(this@RoboServico, "FALHA $parte $id: $motivo")
            RoboSync.guardarErro(this@RoboServico, "$parte ($id): $motivo")
        }
        @JavascriptInterface fun diagnostico(texto: String) = RoboSalaFuturo.diagnostico(this@RoboServico, texto)
        @JavascriptInterface fun notas(): String = RoboSalaFuturo.notasPendentes(this@RoboServico).toString()
        @JavascriptInterface fun guardarEstado(json: String) = RoboSalaFuturo.guardarEstadoScript(this@RoboServico, json)
        @JavascriptInterface fun lerEstado(): String = if (retomando) RoboSalaFuturo.lerEstadoScript(this@RoboServico) else ""
        @JavascriptInterface fun marcarNotas(id: String, indice: Int, campo: String) {
            avancou()
            RoboSalaFuturo.marcarNotas(this@RoboServico, id, indice, campo)
        }
        @JavascriptInterface fun concluirNotas(id: String, resultado: String) =
            RoboSalaFuturo.concluirNotas(this@RoboServico, id, resultado)
        @JavascriptInterface fun terminou(resumo: String) {
            if (resumo.startsWith("✅")) RoboSync.guardarErro(this@RoboServico, null)
            else if (resumo.contains("uma sessão por vez")) RoboSync.guardarErro(this@RoboServico, "Sala do Futuro sem a lista de turmas neste aparelho (a sessão do gov.br parece estar no outro aparelho)")
            handler.post { encerrar(resumo.ifBlank { "Rodada terminou." }) }
        }
    }

    companion object {
        private const val CANAL = "robo_sala_futuro_rodando"
        private const val ACAO_PARAR = "parar"
        private const val ACAO_CANCELAR = "cancelar"
        private const val NOTIF_RODANDO = 7320
        private const val NOTIF_LOGIN = 7321
        private const val NOTIF_FIM = 7322
        private const val NOTIF_AVISO = 7323
        private const val CANAL_RESULTADO = "robo_sala_futuro_resultado"
        /** Script sem dar sinal por este tempo = página travada; o robô recarrega e continua.
         *  (Script vivo mas sem sair do lugar já falha sozinho pelo limite de tentativas.) */
        private const val SEM_AVANCO_MS = 3L * 60 * 1000
        private const val MAX_RECUPERACOES = 3
        private const val VIGIA_MS = 60_000L

        @Volatile var rodando = false

        /** Para a rodada atual, se houver (pausa do painel). */
        fun parar(ctx: Context) {
            if (!rodando) return
            try { ctx.startService(Intent(ctx, RoboServico::class.java).setAction(ACAO_PARAR)) } catch (e: Exception) { }
        }

        /** Cancela só a rodada em andamento (sem pausar o robô). */
        fun cancelar(ctx: Context) {
            if (!rodando) return
            try { ctx.startService(Intent(ctx, RoboServico::class.java).setAction(ACAO_CANCELAR)) } catch (e: Exception) { }
        }

        /** Começa uma rodada em segundo plano. */
        fun iniciar(ctx: Context) {
            ContextCompat.startForegroundService(ctx, Intent(ctx, RoboServico::class.java))
        }
    }
}

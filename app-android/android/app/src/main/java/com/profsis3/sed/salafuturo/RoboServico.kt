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
 * Chave de parada: botão "Parar" na notificação. Tempo máximo: 20 minutos por rodada.
 */
class RoboServico : Service() {

    private var webView: WebView? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private val handler = Handler(Looper.getMainLooper())
    private var injetado = false
    private var paginasSemLogin = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACAO_PARAR) {
            RoboSalaFuturo.parar(this, true)
            RoboSalaFuturo.log(this, "Parado pelo professor (notificação).")
            encerrar("⛔ Robô parado.")
            return START_NOT_STICKY
        }
        iniciarPrimeiroPlano("Abrindo a Sala do Futuro…")
        if (webView != null) return START_NOT_STICKY // já rodando
        RoboSalaFuturo.parar(this, false)
        if (RoboSalaFuturo.pausado(this)) { encerrar("⏸ Robô pausado. Retome no painel do robô (Perfil do EdiProf)."); return START_NOT_STICKY }
        rodando = true
        if (RoboSalaFuturo.pendentes(this).length() == 0) { encerrar(null); return START_NOT_STICKY }
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ediprof:robo").apply { acquire(LIMITE_MS) }
        handler.postDelayed({ encerrar("Tempo máximo da rodada (20 min). O que faltou fica para a próxima.") }, LIMITE_MS)
        criarWebView()
        return START_NOT_STICKY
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
        v.webViewClient = ProfSisWebViewClient(onPageFinishedExtra = { w, url -> aoCarregar(w, url) })
        v.resumeTimers()
        v.onResume()
        webView = v
        v.loadUrl(SalaFuturoActivity.INICIO.trimEnd('/') + "/diario-classe__home")
    }

    private fun aoCarregar(v: WebView, url: String) {
        val host = android.net.Uri.parse(url).host ?: ""
        if (host.contains("acesso.gov.br") || url.lowercase().contains("login")) {
            // Às vezes a Sala do Futuro passa pelo login só para renovar a sessão e volta
            // sozinha. Espera 20 s antes de pedir que o professor entre.
            val esta = url
            handler.postDelayed({
                val agora = webView?.url ?: return@postDelayed
                val h = android.net.Uri.parse(agora).host ?: ""
                if (agora == esta || h.contains("acesso.gov.br") || agora.lowercase().contains("login")) pedirLogin()
            }, 20_000)
            return
        }
        if (!host.contains("saladofuturoprofessor")) return
        v.evaluateJavascript("!!document.querySelector('a.nav-link[class*=sair]') && !document.querySelector('input[type=password]')") { dentro ->
            if (dentro == "true") {
                paginasSemLogin = 0
                val js = try { assets.open("robo/sala-futuro-acoes.js").bufferedReader().use { it.readText() } } catch (e: Exception) { null }
                if (js == null) { encerrar("Script do robô não encontrado no app."); return@evaluateJavascript }
                if (!injetado) RoboSalaFuturo.log(this, "Robô em segundo plano: sessão da Sala do Futuro ativa.")
                injetado = true
                v.evaluateJavascript(js, null)
            } else {
                // A página às vezes termina de montar depois; confere de novo antes de pedir login.
                paginasSemLogin++
                if (paginasSemLogin >= 3) pedirLogin()
                else handler.postDelayed({ webView?.let { aoCarregar(it, it.url ?: url) } }, 4000)
            }
        }
    }

    private fun pedirLogin() {
        RoboSalaFuturo.log(this, "A Sala do Futuro pediu login. Aguardando o professor entrar.")
        val abrir = Intent(this, SalaFuturoActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val pi = PendingIntent.getActivity(this, 7311, abrir, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_LOGIN, NotificationCompat.Builder(this, CANAL)
            .setSmallIcon(android.R.drawable.stat_notify_error)
            .setContentTitle("Robô da Sala do Futuro: entre com o gov.br")
            .setContentText("A sessão caiu. Toque para entrar; depois o robô continua sozinho.")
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
        rodando = false
        handler.removeCallbacksAndMessages(null)
        webView?.let { it.evaluateJavascript("window.__roboSF=true;", null); it.stopLoading(); it.destroy() }
        webView = null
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
        @JavascriptInterface fun tarefas(): String = RoboSalaFuturo.pendentes(this@RoboServico).toString()
        @JavascriptInterface fun parado(): Boolean = RoboSalaFuturo.parado(this@RoboServico)
        @JavascriptInterface fun log(texto: String) {
            RoboSalaFuturo.log(this@RoboServico, texto)
            handler.post { atualizar(texto.take(120)) }
        }
        @JavascriptInterface fun concluir(id: String, parte: String) = RoboSalaFuturo.concluir(this@RoboServico, id, parte)
        @JavascriptInterface fun falhou(id: String, parte: String, motivo: String) =
            RoboSalaFuturo.log(this@RoboServico, "FALHA $parte $id: $motivo")
        @JavascriptInterface fun terminou(resumo: String) {
            handler.post { encerrar(resumo.ifBlank { "Rodada terminou." }) }
        }
    }

    companion object {
        private const val CANAL = "robo_sala_futuro_rodando"
        private const val ACAO_PARAR = "parar"
        private const val NOTIF_RODANDO = 7320
        private const val NOTIF_LOGIN = 7321
        private const val NOTIF_FIM = 7322
        private const val LIMITE_MS = 20L * 60 * 1000

        @Volatile var rodando = false

        /** Para a rodada atual, se houver (pausa do painel). */
        fun parar(ctx: Context) {
            if (!rodando) return
            try { ctx.startService(Intent(ctx, RoboServico::class.java).setAction(ACAO_PARAR)) } catch (e: Exception) { }
        }

        /** Começa uma rodada em segundo plano. */
        fun iniciar(ctx: Context) {
            ContextCompat.startForegroundService(ctx, Intent(ctx, RoboServico::class.java))
        }
    }
}

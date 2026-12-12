package com.profsis3.sed

import android.annotation.SuppressLint
import android.app.Activity
import android.net.Uri
import android.webkit.ValueCallback
import androidx.activity.result.contract.ActivityResultContracts
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import com.profsis3.sed.BuildConfig
import com.profsis3.sed.diagnostics.CrashLogger
import com.profsis3.sed.update.UpdateChecker
import com.profsis3.sed.webview.AppBridge
import com.profsis3.sed.webview.ProfSisWebViewClient

/**
 * Tela unica do app: uma WebView com o proprio ProfSis.
 *
 * A unica relacao com a Sala do Futuro e' a tela de teste de login (SalaFuturoActivity),
 * aberta pelo proprio professor no Perfil (so contas com o robo ligado no Super Admin): uma
 * WebView comum onde ele entra com o gov.br. Ela nao preenche nem injeta script de lancamento.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView

    // A WebView vive dentro de um SwipeRefreshLayout (puxar pra baixo -> recarrega). O
    // SwipeRefreshLayout só dispara o gesto quando a WebView está no topo (canChildScrollUp usa
    // WebView.canScrollVertically), então não atrapalha a rolagem normal da página.
    private lateinit var refresh: SwipeRefreshLayout

    // O site avisa (AppBridge.permitirPuxarAtualizar) quando o dedo está numa janela (modal)
    // ou numa área rolada para baixo: aí puxar para baixo deve rolar a área, não recarregar.
    @Volatile var puxarPermitido = true
    private lateinit var webContainer: FrameLayout

    // <input type="file"> do site (importar planilha de notas, lista de alunos, biblioteca...).
    // Sem onShowFileChooser a WebView ignora o toque no campo de arquivo.
    private var arquivoCallback: ValueCallback<Array<Uri>>? = null
    private val escolherArquivo = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        val cb = arquivoCallback
        arquivoCallback = null
        val uris = if (res.resultCode == Activity.RESULT_OK) WebChromeClient.FileChooserParams.parseResult(res.resultCode, res.data) else null
        cb?.onReceiveValue(uris)
    }

    // <input type="file" capture> (Fotografar entregas): abre a câmera direto. A foto vai
    // para um arquivo do cache do app (FileProvider); TakePicture não pede a permissão
    // CAMERA porque o app não a declara.
    private var fotoUri: Uri? = null
    private val tirarFoto = registerForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val cb = arquivoCallback
        arquivoCallback = null
        val uri = fotoUri
        fotoUri = null
        cb?.onReceiveValue(if (ok && uri != null) arrayOf(uri) else null)
    }

    private fun abrirCamera(): Boolean {
        val pasta = java.io.File(cacheDir, "camera").apply { mkdirs() }
        // Fotos antigas (mais de 2 dias) já foram lidas pelo site: limpa.
        val limite = System.currentTimeMillis() - 2L * 24 * 3600 * 1000
        pasta.listFiles()?.forEach { if (it.lastModified() < limite) it.delete() }
        val arquivo = java.io.File(pasta, "folha_" + System.currentTimeMillis() + ".jpg")
        val uri = androidx.core.content.FileProvider.getUriForFile(this, "$packageName.fileprovider", arquivo)
        fotoUri = uri
        tirarFoto.launch(uri)
        return true
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        CrashLogger.install(this)

        webView = createWebView()
        refresh = wrapInRefresh(webView)

        setContentView(buildLayout())

        if (savedInstanceState == null) {
            webView.loadUrl(PROFSIS_START_URL)
        }

        UpdateChecker.checkForUpdate(this)

        CrashLogger.consumeLastCrash(this)?.let { crashText -> showLastCrashDialog(crashText) }
    }

    /**
     * Sem acesso a logcat do aparelho do usuario pra diagnosticar os crashes reportados -
     * isso mostra o stack trace do ultimo crash (capturado por CrashLogger) com um botao
     * de copiar, pra dar pra colar de volta na conversa com o dev sem precisar de adb.
     */
    private fun showLastCrashDialog(crashText: String) {
        AlertDialog.Builder(this)
            .setTitle("O app fechou da última vez")
            .setMessage(crashText.take(4000))
            .setPositiveButton("Copiar") { _, _ ->
                val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                clipboard.setPrimaryClip(ClipData.newPlainText("Crash ProfSis3", crashText))
                Toast.makeText(this, "Copiado!", Toast.LENGTH_SHORT).show()
            }
            .setNegativeButton("Fechar", null)
            .setCancelable(true)
            .show()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(): WebView {
        val webView = WebView(this)
        webView.layoutParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
        )
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        // O site reconhece o app por aqui e troca "Instalar app" por "Verificar atualização".
        webView.settings.userAgentString = webView.settings.userAgentString + " EdiProfApp/" + BuildConfig.VERSION_NAME
        webView.addJavascriptInterface(AppBridge(this), "EdiProfApp")
        // NAO habilitar setSupportMultipleWindows/javaScriptCanOpenWindowsAutomatically nem
        // usar um WebChromeClient com onCreateWindow aqui: a versao anterior (sem nenhum dos
        // dois) nunca fechava sozinha; assim que isso foi habilitado (pra tentar suportar
        // window.open(), muito usado pelo ProfSis em preview de relatorio/PDF), o app passou a
        // fechar sozinho ao logar/abrir a "engrenagem" do ProfSis. Sem suporte a multiplas
        // janelas, window.open() volta a ser um no-op inofensivo (como era antes) em vez de
        // acionar esse caminho de codigo.
        // So' o seletor de arquivos e' tratado aqui (nada de janelas novas, ver acima).
        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: WebChromeClient.FileChooserParams?,
            ): Boolean {
                arquivoCallback?.onReceiveValue(null)
                arquivoCallback = filePathCallback
                val querFoto = fileChooserParams?.isCaptureEnabled == true &&
                    (fileChooserParams?.acceptTypes?.any { it.startsWith("image") } == true)
                if (querFoto) {
                    try { return abrirCamera() } catch (e: Exception) { /* cai no seletor comum */ }
                }
                return try {
                    val intent = fileChooserParams?.createIntent()
                        ?: android.content.Intent(android.content.Intent.ACTION_GET_CONTENT).apply {
                            addCategory(android.content.Intent.CATEGORY_OPENABLE); type = "*/*"
                        }
                    // Planilha (.xlsx) costuma vir com tipo vazio no filtro: abre tudo.
                    if (intent.type.isNullOrBlank() || intent.type?.contains("sheet") == true || intent.type?.startsWith(".") == true) intent.type = "*/*"
                    escolherArquivo.launch(intent)
                    true
                } catch (e: Exception) {
                    arquivoCallback = null
                    filePathCallback?.onReceiveValue(null)
                    Toast.makeText(this@MainActivity, "Não consegui abrir o seletor de arquivos.", Toast.LENGTH_SHORT).show()
                    true
                }
            }
        }

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        webView.webViewClient = ProfSisWebViewClient(
            onPageFinishedExtra = { _, _ -> stopRefresh() },
            onRenderProcessGoneExtra = { recreateWebView() },
        )

        return webView
    }

    /**
     * Envolve a WebView num SwipeRefreshLayout: puxar a página pra baixo (estando no topo)
     * recarrega a WebView. O spinner é escondido quando a página termina de carregar (ver
     * stopRefresh no onPageFinished).
     */
    private fun wrapInRefresh(webView: WebView): SwipeRefreshLayout {
        return SwipeRefreshLayout(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            addView(webView)
            setOnRefreshListener { this@MainActivity.webView.reload() }
            setOnChildScrollUpCallback { _, _ -> !puxarPermitido || this@MainActivity.webView.canScrollVertically(-1) }
        }
    }

    /** Esconde o spinner do pull-to-refresh (chamado quando a página termina de carregar). */
    private fun stopRefresh() {
        if (::refresh.isInitialized) refresh.isRefreshing = false
    }

    /**
     * Sem isso, quando o processo de renderizacao do WebView cai (comum sob pressao de
     * memoria), o Android mata o app inteiro (ver ProfSisWebViewClient.onRenderProcessGone).
     * Recria a WebView preservando a sessao/cookies (que sao globais ao app).
     */
    private fun recreateWebView() {
        try {
            refresh.removeView(webView)
            webView.destroy()

            val fresh = createWebView()
            refresh.addView(fresh)
            refresh.isRefreshing = false
            webView = fresh

            fresh.loadUrl(PROFSIS_START_URL)
        } catch (e: Exception) {
            // Este e' o proprio tratamento de crash do WebView (onRenderProcessGone) -
            // se ele mesmo falhar, so' loga; nao pode propagar e derrubar o app de novo.
            android.util.Log.e("MainActivity", "Falha ao recriar WebView apos crash do processo de renderizacao.", e)
        }
    }

    private fun buildLayout(): View {
        webContainer = FrameLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
            addView(refresh)
        }

        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            addView(webContainer)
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
        // Endereço novo (EdiProf). O github.io é bloqueado no wi-fi de muitas escolas.
        private const val PROFSIS_START_URL = "https://ediprof.vercel.app/"
    }
}

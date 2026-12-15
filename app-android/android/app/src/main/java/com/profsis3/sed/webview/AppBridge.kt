package com.profsis3.sed.webview

import android.app.Activity
import android.content.Intent
import android.webkit.JavascriptInterface
import com.profsis3.sed.BuildConfig
import com.profsis3.sed.salafuturo.RoboSalaFuturo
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

    /**
     * "Baixar" de qualquer ferramenta do site (PDF, .zip, imagem...). A WebView não baixa
     * arquivo criado no próprio site (blob:); o site (baixar_no_app.js) manda o conteúdo em
     * base64. Salva em Downloads/EdiProf (Android 10+, sem pedir permissão) e abre o arquivo.
     * No Android 9 ou menos, salva no cache do app e abre/compartilha.
     */
    @JavascriptInterface
    fun salvarArquivo(base64: String, nome: String, mime: String) {
        try {
            val bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
            val seguro = nome.replace(Regex("[\\\\/:*?\"<>|]"), "_").trim().ifBlank { "arquivo" }
            val tipo = mime.ifBlank { "application/octet-stream" }
            val uri: android.net.Uri
            var ondeFicou = ""
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
                val valores = android.content.ContentValues().apply {
                    put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, seguro)
                    put(android.provider.MediaStore.MediaColumns.MIME_TYPE, tipo)
                    put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH, android.os.Environment.DIRECTORY_DOWNLOADS + "/EdiProf")
                }
                val resolver = activity.contentResolver
                uri = resolver.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, valores)
                    ?: throw Exception("não deu para criar o arquivo em Downloads")
                resolver.openOutputStream(uri)?.use { it.write(bytes) } ?: throw Exception("não deu para gravar")
                ondeFicou = "Salvo em Downloads/EdiProf"
            } else {
                val pasta = java.io.File(activity.cacheDir, "pdf").apply { mkdirs() }
                val arquivo = java.io.File(pasta, seguro)
                arquivo.writeBytes(bytes)
                uri = androidx.core.content.FileProvider.getUriForFile(activity, activity.packageName + ".fileprovider", arquivo)
            }
            val abrir = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, tipo)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.runOnUiThread {
                if (ondeFicou.isNotEmpty()) android.widget.Toast.makeText(activity, "$ondeFicou: $seguro", android.widget.Toast.LENGTH_LONG).show()
                try {
                    activity.startActivity(Intent.createChooser(abrir, "Abrir $seguro"))
                } catch (e: Exception) {
                    if (ondeFicou.isEmpty()) android.widget.Toast.makeText(activity, "Nenhum app para abrir este arquivo.", android.widget.Toast.LENGTH_LONG).show()
                }
            }
        } catch (e: Exception) {
            activity.runOnUiThread {
                android.widget.Toast.makeText(activity, "Não consegui salvar o arquivo: " + e.message, android.widget.Toast.LENGTH_LONG).show()
            }
        }
    }

    /**
     * A WebView não baixa arquivo gerado no site (blob:). O site manda o PDF em base64
     * (etiquetas de entrega) e o app abre no leitor de PDF do aparelho, de onde dá para
     * imprimir ou compartilhar.
     */
    @JavascriptInterface
    fun abrirPdf(base64: String, nome: String) {
        try {
            val pasta = java.io.File(activity.cacheDir, "pdf").apply { mkdirs() }
            val seguro = nome.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "arquivo.pdf" }
            val arquivo = java.io.File(pasta, seguro)
            arquivo.writeBytes(android.util.Base64.decode(base64, android.util.Base64.DEFAULT))
            val uri = androidx.core.content.FileProvider.getUriForFile(activity, activity.packageName + ".fileprovider", arquivo)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/pdf")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.runOnUiThread {
                try {
                    activity.startActivity(Intent.createChooser(intent, "Abrir PDF"))
                } catch (e: Exception) {
                    android.widget.Toast.makeText(activity, "Nenhum leitor de PDF instalado.", android.widget.Toast.LENGTH_LONG).show()
                }
            }
        } catch (e: Exception) {
            activity.runOnUiThread {
                android.widget.Toast.makeText(activity, "Não consegui abrir o PDF: " + e.message, android.widget.Toast.LENGTH_LONG).show()
            }
        }
    }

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

    /** Tarefas do robô (lista JSON montada por app.js, tarefasRoboSalaFuturo). Agenda o fim das aulas. */
    @JavascriptInterface
    fun agendarRoboSalaFuturo(json: String) {
        RoboSalaFuturo.agendar(activity, json)
        if (android.os.Build.VERSION.SDK_INT >= 33 &&
            activity.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            activity.runOnUiThread { activity.requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 7304) }
        }
    }

    /** Situação do robô: pendentes, parado e últimas linhas do registro (JSON). */
    @JavascriptInterface
    fun estadoRoboSalaFuturo(): String = RoboSalaFuturo.estado(activity)

    /** Lança agora as aulas que já terminaram (botão do Perfil). */
    @JavascriptInterface
    fun rodarRoboSalaFuturo() {
        activity.runOnUiThread { com.profsis3.sed.salafuturo.RoboServico.iniciar(activity) }
    }

    // ---- Painel do robô (Perfil > Robô > Painel)
    @JavascriptInterface
    fun pausarRoboSalaFuturo(sim: Boolean) = RoboSalaFuturo.pausar(activity, sim)

    /** Cancela só a rodada em andamento; o robô continua ativo. */
    @JavascriptInterface
    fun cancelarRodadaSalaFuturo() = com.profsis3.sed.salafuturo.RoboServico.cancelar(activity)

    @JavascriptInterface
    fun recomecarRoboSalaFuturo() { RoboSalaFuturo.recomecarHoje(activity); com.profsis3.sed.salafuturo.RoboSync.sincronizarTudo(activity) }

    @JavascriptInterface
    fun refazerRoboSalaFuturo(id: String, parte: String) { RoboSalaFuturo.refazer(activity, id, parte); com.profsis3.sed.salafuturo.RoboSync.sincronizarTudo(activity) }

    @JavascriptInterface
    fun limparLogRoboSalaFuturo() = RoboSalaFuturo.limparVisao(activity)

    @JavascriptInterface
    fun logRoboSalaFuturo(todas: Boolean): String = RoboSalaFuturo.logPainel(activity, todas)

    /** O professor confirma que uma parte já está lançada na Sala do Futuro (o robô não refaz). */
    @JavascriptInterface
    fun marcarFeitoRoboSalaFuturo(id: String, parte: String) {
        RoboSalaFuturo.concluir(activity, id, parte)
        RoboSalaFuturo.log(activity, "✔ Professor marcou $parte da aula $id como já lançada.")
        com.profsis3.sed.salafuturo.RoboSync.sincronizarTudo(activity)
    }

    /** false enquanto o dedo está numa janela/área rolável que não está no topo (sem recarregar). */
    @JavascriptInterface
    fun permitirPuxarAtualizar(sim: Boolean) {
        (activity as? com.profsis3.sed.MainActivity)?.puxarPermitido = sim
    }

    /** O professor salvou a chamada no EdiProf: lança essa turma já, em segundo plano. */
    @JavascriptInterface
    fun liberarRoboSalaFuturo(data: String, turmaId: String) {
        RoboSalaFuturo.liberar(activity, data, turmaId)
        activity.runOnUiThread { RoboSalaFuturo.disparar(activity) }
    }

    // ---- Notas (aba Trabalhos): pedir ao robô para ler ou lançar notas de uma turma.
    @JavascriptInterface
    fun pedirNotasSalaFuturo(json: String) {
        RoboSalaFuturo.pedirNotas(activity, json)
        activity.runOnUiThread { RoboSalaFuturo.disparar(activity) }
    }

    /** {"resultados":[...], "pendentes":[...]} — o EdiProf importa e apaga cada resultado. */
    @JavascriptInterface
    fun resultadosNotasSalaFuturo(): String = RoboSalaFuturo.resultadosNotas(activity)

    @JavascriptInterface
    fun apagarResultadoNotasSalaFuturo(id: String) = RoboSalaFuturo.apagarResultadoNotas(activity, id)

    @JavascriptInterface
    fun cancelarNotasSalaFuturo() = RoboSalaFuturo.cancelarNotas(activity)

    // ---- Robô em mais de um aparelho (RoboSync): o EdiProf passa o login do Firebase para o
    // app conferir, antes de cada rodada, se outro aparelho já está lançando.
    @JavascriptInterface
    fun configurarSyncRobo(json: String) {
        com.profsis3.sed.salafuturo.RoboSync.configurar(activity, json)
        com.profsis3.sed.salafuturo.RoboSync.sincronizarTudo(activity)
    }

    /** {aparelho, nome, configurado, uid} deste aparelho. */
    @JavascriptInterface
    fun infoSyncRobo(): String = com.profsis3.sed.salafuturo.RoboSync.info(activity)

    /** Traz as marcas dos outros aparelhos e manda as daqui, a situação e o registro (segundo plano). */
    @JavascriptInterface
    fun sincronizarRobo() = com.profsis3.sed.salafuturo.RoboSync.sincronizarTudo(activity)

    /** Retratos de tela do robô (diagnóstico), para o EdiProf mandar ao banco. */
    @JavascriptInterface
    fun diagnosticosRoboSalaFuturo(): String = RoboSalaFuturo.diagnosticos(activity)

    /** Abre a Sala do Futuro com o painel das notas de uma atividade, para o professor digitar. */
    @JavascriptInterface
    fun abrirColaNotasSalaFuturo(json: String) {
        activity.runOnUiThread {
            activity.startActivity(Intent(activity, SalaFuturoActivity::class.java).putExtra(SalaFuturoActivity.EXTRA_COLA, json))
        }
    }
}

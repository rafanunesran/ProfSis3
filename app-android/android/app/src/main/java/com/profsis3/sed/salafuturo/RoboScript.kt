package com.profsis3.sed.salafuturo

import android.content.Context
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Scripts do robô (pasta assets/robo) atualizados pelo SITE, sem precisar de APK novo (pedido do
 * professor, 09/12/2026). A cada rodada o app baixa https://ediprof.vercel.app/robo/<nome> e
 * guarda no aparelho. Ordem de uso: o baixado (se veio desta versão do app ou de depois), senão
 * o que veio dentro do APK. Só aceita arquivo que comece com o comentário de cabeçalho e fale
 * com a ponte do app (RoboApp), para nunca rodar uma página de erro no lugar do robô.
 */
object RoboScript {
    private const val BASE = "https://ediprof.vercel.app/robo/"
    val NOMES = listOf("sala-futuro-acoes.js", "etiquetas-notas.js")

    private fun pasta(ctx: Context) = File(ctx.filesDir, "robo").apply { mkdirs() }
    private fun versaoApp(ctx: Context): Long = try {
        val p = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
        if (android.os.Build.VERSION.SDK_INT >= 28) p.longVersionCode else @Suppress("DEPRECATION") p.versionCode.toLong()
    } catch (e: Exception) { 0L }

    private fun valido(nome: String, txt: String) =
        txt.length > 500 && txt.trimStart().startsWith("/*") && (nome != "sala-futuro-acoes.js" || txt.contains("RoboApp"))

    /** Baixa os scripts do site (chamar fora da thread principal). */
    fun atualizar(ctx: Context) {
        val app = ctx.applicationContext
        NOMES.forEach { nome ->
            try {
                val c = URL(BASE + nome + "?t=" + System.currentTimeMillis()).openConnection() as HttpURLConnection
                c.connectTimeout = 8000; c.readTimeout = 8000
                c.setRequestProperty("Cache-Control", "no-cache")
                if (c.responseCode == 200) {
                    val txt = c.inputStream.bufferedReader().use { it.readText() }
                    if (valido(nome, txt)) {
                        File(pasta(app), nome).writeText(txt)
                        File(pasta(app), "$nome.versao").writeText(versaoApp(app).toString())
                    }
                }
                c.disconnect()
            } catch (e: Exception) { }
        }
    }

    fun atualizarEmSegundoPlano(ctx: Context) { val app = ctx.applicationContext; Thread { atualizar(app) }.start() }

    /** Texto do script: o baixado do site, ou o do APK. */
    fun ler(ctx: Context, nome: String): String? {
        try {
            val f = File(pasta(ctx), nome)
            val v = File(pasta(ctx), "$nome.versao").takeIf { it.exists() }?.readText()?.trim()?.toLongOrNull() ?: 0L
            if (f.exists() && v >= versaoApp(ctx)) {
                val txt = f.readText()
                if (valido(nome, txt)) return txt
            }
        } catch (e: Exception) { }
        return try { ctx.assets.open("robo/$nome").bufferedReader().use { it.readText() } } catch (e: Exception) { null }
    }
}

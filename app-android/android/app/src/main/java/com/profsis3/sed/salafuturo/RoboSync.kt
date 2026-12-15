package com.profsis3.sed.salafuturo

import android.content.Context
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

/**
 * Robô em mais de um aparelho (pedido do professor, 09/12/2026): o mesmo professor usa o
 * EdiProf em dois ou mais celulares, e só UM pode lançar por vez.
 *
 * Três documentos no Firestore (coleção system, como o registro do robô; nada de estudante):
 *  - system/robo_trava_<uid>  → quem está lançando agora: {aparelho, nome, ate, desde}.
 *    Vale por TRAVA_MS e é renovada a cada RENOVA_MS enquanto a rodada anda. Se o aparelho
 *    some (bateria, Android matou o app, sem internet), a trava vence e o outro assume.
 *  - system/robo_sync_<uid>   → o que já foi lançado (feitos.<aula>.<parte> = {v, em, por}) e
 *    a situação de cada aparelho (aparelhos.<id> = {nome, visto, situacao, rodando, erro}).
 *  - system/robo_log_<uid>_<aparelho> → registro de cada aparelho, para o painel do outro.
 *
 * Acesso: o EdiProf (app.js) passa ao app o token de renovação do login do Firebase; aqui ele
 * vira um token de acesso pela API do Google, como faz o próprio site. Sem isso (EdiProf ainda
 * não aberto neste aparelho depois da atualização), o robô trabalha sozinho como antes.
 * Toda chamada de rede daqui é síncrona: chame fora da thread principal.
 */
object RoboSync {
    private const val PREFS = "robo_sync"
    const val TRAVA_MS = 3L * 60 * 1000
    const val RENOVA_MS = 60L * 1000
    private const val TIMEOUT = 12_000

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    // ------------------------------------------------------------------ identidade

    fun aparelho(ctx: Context): String {
        val p = prefs(ctx)
        p.getString("aparelho", null)?.let { return it }
        val id = "a" + UUID.randomUUID().toString().replace("-", "").take(16)
        p.edit().putString("aparelho", id).apply()
        return id
    }

    fun nome(ctx: Context): String {
        prefs(ctx).getString("nome", null)?.takeIf { it.isNotBlank() }?.let { return it }
        val fab = Build.MANUFACTURER.orEmpty().replaceFirstChar { it.uppercase() }
        val mod = Build.MODEL.orEmpty()
        return (if (mod.startsWith(fab, true)) mod else "$fab $mod").trim().ifBlank { "Celular" }
    }

    fun configurado(ctx: Context) = prefs(ctx).getString("uid", null) != null && prefs(ctx).getString("refresh", null) != null

    /** O EdiProf manda {uid, refreshToken, apiKey, projectId, nome?}. Vazio = sair. */
    fun configurar(ctx: Context, json: String) {
        val o = try { JSONObject(json) } catch (e: Exception) { return }
        val e = prefs(ctx).edit()
        val uid = o.optString("uid")
        if (uid.isBlank()) { e.remove("uid").remove("refresh").remove("idToken").apply(); return }
        if (uid != prefs(ctx).getString("uid", null)) e.remove("idToken")
        e.putString("uid", uid)
        o.optString("refreshToken").takeIf { it.isNotBlank() }?.let { e.putString("refresh", it) }
        o.optString("apiKey").takeIf { it.isNotBlank() }?.let { e.putString("apiKey", it) }
        o.optString("projectId").takeIf { it.isNotBlank() }?.let { e.putString("projeto", it) }
        o.optString("nome").takeIf { it.isNotBlank() }?.let { e.putString("nome", it.take(40)) }
        e.apply()
    }

    fun info(ctx: Context): String = JSONObject()
        .put("aparelho", aparelho(ctx)).put("nome", nome(ctx)).put("configurado", configurado(ctx))
        .put("uid", prefs(ctx).getString("uid", "")).toString()

    // ------------------------------------------------------------------ rede

    private fun token(ctx: Context): String? {
        val p = prefs(ctx)
        val atual = p.getString("idToken", null)
        if (atual != null && p.getLong("idTokenAte", 0) > System.currentTimeMillis() + 120_000) return atual
        val refresh = p.getString("refresh", null) ?: return null
        val key = p.getString("apiKey", null) ?: return null
        val (cod, txt) = http("POST", "https://securetoken.googleapis.com/v1/token?key=$key",
            "grant_type=refresh_token&refresh_token=" + URLEncoder.encode(refresh, "UTF-8"), null, "application/x-www-form-urlencoded")
        if (cod != 200) return null
        val r = try { JSONObject(txt) } catch (e: Exception) { return null }
        val id = r.optString("id_token").ifBlank { return null }
        p.edit().putString("idToken", id)
            .putLong("idTokenAte", System.currentTimeMillis() + r.optString("expires_in", "3600").toLong() * 1000)
            .putString("refresh", r.optString("refresh_token").ifBlank { refresh }).apply()
        return id
    }

    private fun http(metodo: String, url: String, corpo: String?, token: String?, tipo: String = "application/json"): Pair<Int, String> {
        return try {
            val c = URL(url).openConnection() as HttpURLConnection
            c.connectTimeout = TIMEOUT; c.readTimeout = TIMEOUT
            // HttpURLConnection não faz PATCH; as APIs do Google aceitam o método no cabeçalho.
            if (metodo == "PATCH") { c.requestMethod = "POST"; c.setRequestProperty("X-HTTP-Method-Override", "PATCH") }
            else c.requestMethod = metodo
            if (token != null) c.setRequestProperty("Authorization", "Bearer $token")
            if (corpo != null) {
                c.doOutput = true
                c.setRequestProperty("Content-Type", tipo)
                c.outputStream.use { it.write(corpo.toByteArray()) }
            }
            val cod = c.responseCode
            val txt = (if (cod in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
            c.disconnect()
            cod to txt
        } catch (e: Exception) { -1 to (e.javaClass.simpleName + ": " + e.message) }
    }

    private fun base(ctx: Context) =
        "https://firestore.googleapis.com/v1/projects/" + (prefs(ctx).getString("projeto", null) ?: "profsis3") + "/databases/(default)/documents/system/"

    private fun uid(ctx: Context) = prefs(ctx).getString("uid", "") ?: ""

    private class Doc(val campos: JSONObject, val atualizado: String?)

    /** Lê um documento: null se a rede falhou; Doc vazio se não existe. */
    private fun ler(ctx: Context, nomeDoc: String): Doc? {
        val tk = token(ctx) ?: return null
        val (cod, txt) = http("GET", base(ctx) + nomeDoc, null, tk)
        if (cod == 404) return Doc(JSONObject(), null)
        if (cod != 200) return null
        val o = try { JSONObject(txt) } catch (e: Exception) { return null }
        return Doc(o.optJSONObject("fields") ?: JSONObject(), o.optString("updateTime").ifBlank { null })
    }

    /**
     * Grava os campos dados (só os listados em caminhos; um caminho sem valor em campos é
     * apagado). condicao: "exists=false" ou "updateTime=..." para a trava. Devolve o código HTTP.
     */
    private fun gravar(ctx: Context, nomeDoc: String, campos: JSONObject, caminhos: List<String>, condicao: String? = null): Int {
        val tk = token(ctx) ?: return -1
        val q = StringBuilder()
        caminhos.forEach { q.append(if (q.isEmpty()) "?" else "&").append("updateMask.fieldPaths=").append(URLEncoder.encode(it, "UTF-8")) }
        if (condicao != null) {
            val (k, v) = condicao.split("=", limit = 2)
            q.append(if (q.isEmpty()) "?" else "&").append("currentDocument.").append(k).append("=").append(URLEncoder.encode(v, "UTF-8"))
        }
        return http("PATCH", base(ctx) + nomeDoc + q, JSONObject().put("fields", campos).toString(), tk).first
    }

    // Valores do Firestore (REST) <-> JSON comum.
    private fun fv(v: Any?): JSONObject = when (v) {
        null -> JSONObject().put("nullValue", JSONObject.NULL)
        is Boolean -> JSONObject().put("booleanValue", v)
        is Int, is Long -> JSONObject().put("integerValue", v.toString())
        is Double -> JSONObject().put("doubleValue", v)
        is JSONObject -> JSONObject().put("mapValue", JSONObject().put("fields", JSONObject().also { f -> v.keys().forEach { k -> f.put(k, fv(v.opt(k))) } }))
        else -> JSONObject().put("stringValue", v.toString())
    }

    private fun jv(v: JSONObject?): Any? {
        if (v == null) return null
        return when {
            v.has("stringValue") -> v.optString("stringValue")
            v.has("booleanValue") -> v.optBoolean("booleanValue")
            v.has("integerValue") -> v.optString("integerValue").toLongOrNull() ?: 0L
            v.has("doubleValue") -> v.optDouble("doubleValue")
            v.has("mapValue") -> JSONObject().also { o ->
                val f = v.optJSONObject("mapValue")?.optJSONObject("fields") ?: JSONObject()
                f.keys().forEach { k -> o.put(k, jv(f.optJSONObject(k))) }
            }
            else -> null
        }
    }

    private fun campo(d: Doc, nome: String) = jv(d.campos.optJSONObject(nome))

    /** Caminho de campo com nomes "estranhos" (traço, número no começo) entre crases. */
    private fun cam(vararg partes: String) = partes.joinToString(".") { if (Regex("^[A-Za-z_][A-Za-z_0-9]*$").matches(it)) it else "`" + it.replace("`", "\\`") + "`" }

    // ------------------------------------------------------------------ trava

    sealed class Vez {
        /** Este aparelho pode lançar. assumiuDe = nome do aparelho que sumiu no meio da rodada. */
        data class Minha(val assumiuDe: String?) : Vez()
        data class Ocupada(val nome: String, val ate: Long) : Vez()
        /** Sem acesso ao EdiProf na nuvem: lança como antes (um aparelho só). */
        data class SemSync(val motivo: String) : Vez()
    }

    @Volatile var perdeuTrava = false

    fun pegarTrava(ctx: Context): Vez {
        perdeuTrava = false
        if (!configurado(ctx)) return Vez.SemSync("EdiProf ainda não conectado neste aparelho")
        val eu = aparelho(ctx)
        val doc = "robo_trava_" + uid(ctx)
        repeat(3) {
            val d = ler(ctx, doc) ?: return Vez.SemSync("sem conexão com o EdiProf")
            val dono = campo(d, "aparelho") as? String
            val ate = (campo(d, "ate") as? Long) ?: 0L
            val agora = System.currentTimeMillis()
            if (dono != null && dono != eu && ate > agora) return Vez.Ocupada((campo(d, "nome") as? String) ?: "outro aparelho", ate)
            val sumiu = if (dono != null && dono != eu && ate > 0) (campo(d, "nome") as? String) ?: "outro aparelho" else null
            val novo = JSONObject().put("aparelho", fv(eu)).put("nome", fv(nome(ctx)))
                .put("ate", fv(agora + TRAVA_MS)).put("desde", fv(agora))
            val cond = if (d.atualizado == null) "exists=false" else "updateTime=" + d.atualizado
            val cod = gravar(ctx, doc, novo, listOf("aparelho", "nome", "ate", "desde"), cond)
            if (cod == 200) return Vez.Minha(sumiu)
            if (cod != 400 && cod != 409 && cod != 412) return Vez.SemSync("trava não gravada ($cod)")
            // Outro aparelho gravou no mesmo instante: lê de novo.
        }
        return Vez.SemSync("trava recusada 3 vezes")
    }

    /** Renova a trava. false = outro aparelho tomou (este deve parar). */
    fun renovarTrava(ctx: Context): Boolean {
        if (!configurado(ctx)) return true
        val doc = "robo_trava_" + uid(ctx)
        val d = ler(ctx, doc) ?: return true // sem rede agora: segue; a trava vale 3 min
        val dono = campo(d, "aparelho") as? String
        if (dono != null && dono != aparelho(ctx) && ((campo(d, "ate") as? Long) ?: 0L) > System.currentTimeMillis()) {
            perdeuTrava = true
            return false
        }
        gravar(ctx, doc, JSONObject().put("aparelho", fv(aparelho(ctx))).put("nome", fv(nome(ctx)))
            .put("ate", fv(System.currentTimeMillis() + TRAVA_MS)), listOf("aparelho", "nome", "ate"))
        return true
    }

    fun soltarTrava(ctx: Context) {
        if (!configurado(ctx)) return
        val doc = "robo_trava_" + uid(ctx)
        val d = ler(ctx, doc) ?: return
        if (campo(d, "aparelho") != aparelho(ctx)) return
        gravar(ctx, doc, JSONObject().put("ate", fv(0L)), listOf("ate"))
    }

    // ------------------------------------------------------------------ o que já foi lançado

    /** Traz as marcas dos outros aparelhos (a mais nova de cada parte vale) e manda as daqui. */
    fun sincronizarFeitos(ctx: Context): Boolean {
        if (!configurado(ctx)) return false
        RoboSalaFuturo.subirFeitosAntigos(ctx)
        val d = ler(ctx, "robo_sync_" + uid(ctx)) ?: return false
        val remotos = (campo(d, "feitos") as? JSONObject) ?: JSONObject()
        val principal = (campo(d, "principal") as? String) ?: ""
        val nomes = (campo(d, "aparelhos") as? JSONObject) ?: JSONObject()
        prefs(ctx).edit().putString("principal", principal)
            .putString("principal_nome", nomes.optJSONObject(principal)?.optString("nome") ?: "").apply()
        RoboSalaFuturo.mesclarFeitos(ctx, remotos)
        // Apaga da nuvem as marcas com mais de 30 dias.
        val limite = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date(System.currentTimeMillis() - 30L * 24 * 3600 * 1000))
        val velhos = remotos.keys().asSequence().filter { it.take(10) < limite }.toList()
        return enviarFeitos(ctx, velhos)
    }

    /** Manda as marcas que ainda não subiram (fila guardada no aparelho). */
    fun enviarFeitos(ctx: Context, apagar: List<String> = emptyList()): Boolean {
        if (!configurado(ctx)) return false
        val fila = RoboSalaFuturo.feitosParaEnviar(ctx)
        if (fila.length() == 0 && apagar.isEmpty()) return true
        val porAula = JSONObject()
        val caminhos = ArrayList<String>()
        for (i in 0 until fila.length()) {
            val m = fila.optJSONObject(i) ?: continue
            val id = m.optString("id"); val parte = m.optString("parte")
            val aula = porAula.optJSONObject(id) ?: JSONObject().also { porAula.put(id, it) }
            aula.put(parte, JSONObject().put("v", m.optBoolean("v")).put("em", m.optLong("em")).put("por", m.optString("por"))
                .also { if (m.optString("s").isNotEmpty()) it.put("s", m.optString("s")) })
            caminhos.add(cam("feitos", id, parte))
        }
        apagar.forEach { caminhos.add(cam("feitos", it)) }
        val cod = gravar(ctx, "robo_sync_" + uid(ctx), JSONObject().put("feitos", fv(porAula)), caminhos)
        if (cod == 200) RoboSalaFuturo.feitosEnviados(ctx, fila.length())
        return cod == 200
    }

    // ------------------------------------------------------------------ situação e registro

    /** Situação deste aparelho, para o painel dos outros. */
    fun situacao(ctx: Context, texto: String, rodando: Boolean, erro: String? = null) {
        if (!configurado(ctx)) return
        val eu = aparelho(ctx)
        val v = JSONObject().put("nome", nome(ctx)).put("visto", System.currentTimeMillis())
            .put("situacao", texto.take(200)).put("rodando", rodando).put("erro", (erro ?: "").take(300))
            .put("versao", try { ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName ?: "" } catch (e: Exception) { "" })
        gravar(ctx, "robo_sync_" + uid(ctx), JSONObject().put("aparelhos", fv(JSONObject().put(eu, v))), listOf(cam("aparelhos", eu)))
    }

    /** Registro deste aparelho (400 linhas) e retratos de tela, para o painel dos outros e o suporte. */
    fun enviarLog(ctx: Context) {
        if (!configurado(ctx)) return
        val lista = try { JSONArray(RoboSalaFuturo.logPainel(ctx, true)) } catch (e: Exception) { JSONArray() }
        val ult = JSONArray()
        for (i in maxOf(0, lista.length() - 400) until lista.length()) ult.put(lista.optJSONObject(i))
        val marca = ult.length().toString() + ":" + (ult.optJSONObject(ult.length() - 1)?.optLong("em") ?: 0)
        if (marca == prefs(ctx).getString("log_enviado", "")) return
        val f = SimpleDateFormat("dd/MM/yyyy HH:mm:ss", Locale.US).apply { timeZone = TimeZone.getTimeZone("America/Sao_Paulo") }
        val linhas = StringBuilder()
        for (i in 0 until ult.length()) ult.optJSONObject(i)?.let { linhas.append(f.format(Date(it.optLong("em")))).append("  ").append(it.optString("t")).append('\n') }
        val diags = try { JSONArray(RoboSalaFuturo.diagnosticos(ctx)) } catch (e: Exception) { JSONArray() }
        val dtxt = StringBuilder()
        for (i in 0 until diags.length()) diags.optJSONObject(i)?.let { dtxt.append("=== ").append(f.format(Date(it.optLong("em")))).append('\n').append(it.optString("t")).append("\n\n") }
        val campos = JSONObject().put("em", fv(System.currentTimeMillis())).put("nome", fv(nome(ctx)))
            .put("aparelho", fv(aparelho(ctx))).put("itens", fv(ult.toString()))
            .put("linhas", fv(linhas.toString())).put("diagnosticos", fv(dtxt.toString().takeLast(200000)))
        val cod = gravar(ctx, "robo_log_" + uid(ctx) + "_" + aparelho(ctx), campos, listOf("em", "nome", "aparelho", "itens", "linhas", "diagnosticos"))
        if (cod == 200) prefs(ctx).edit().putString("log_enviado", marca).apply()
    }

    /** Tudo de uma vez, em segundo plano: marcas, situação e registro (ao abrir o EdiProf/painel). */
    fun sincronizarTudo(ctx: Context) {
        val app = ctx.applicationContext
        Thread {
            try {
                sincronizarFeitos(app)
                if (!RoboServico.rodando) situacao(app, if (RoboSalaFuturo.pausado(app)) "⏸ Pausado" else "🟢 Ativo", false, ultimoErro(app))
                enviarLog(app)
            } catch (e: Exception) { }
        }.start()
    }

    /**
     * Aparelho escolhido no painel para lançar (vazio = automático). Pedido de 10/12: a Sala do
     * Futuro mantém um login por vez, então trocar de aparelho derrubava o login do outro.
     * Devolve o nome do outro aparelho quando NÃO é este que lança; null quando este pode lançar.
     */
    fun outroLanca(ctx: Context): String? {
        val p = prefs(ctx).getString("principal", "") ?: ""
        if (p.isBlank() || p == aparelho(ctx)) return null
        return prefs(ctx).getString("principal_nome", "")?.ifBlank { null } ?: "outro aparelho"
    }

    /** Última falha registrada na rodada mais recente (para os outros aparelhos verem). */
    fun ultimoErro(ctx: Context): String? = prefs(ctx).getString("ultimo_erro", null)?.ifBlank { null }
    fun guardarErro(ctx: Context, erro: String?) { prefs(ctx).edit().putString("ultimo_erro", erro ?: "").apply() }
}

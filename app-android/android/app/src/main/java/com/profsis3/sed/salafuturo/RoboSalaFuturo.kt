package com.profsis3.sed.salafuturo

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/**
 * Fila do robô da Sala do Futuro no aparelho.
 *
 * O EdiProf (app.js, tarefasRoboSalaFuturo) manda as aulas do dia: turma, horário, faltosos e
 * texto do registro. Aqui elas ficam guardadas, e um alarme toca 2 min depois do INÍCIO de cada
 * aula (campo "libera", pedido de 15/12; tarefas antigas sem ele: 5 min antes do fim), ou o
 * EdiProf libera na hora, quando o professor salva a chamada (liberar). Quando as tarefas chegam
 * de novo e os faltosos ou o registro de uma aula já lançada mudaram (assinChamada /
 * assinRegistro diferentes da marca guardada no lançamento), a parte volta para a fila. No
 * alarme o app liga o RoboServico, que lança em segundo plano (ou, se o Android não deixar começar
 * sozinho, mostra um aviso que abre com um toque). Quem preenche a página é o script
 * assets/robo/sala-futuro-acoes.js, rodado em segundo plano pelo RoboServico.
 *
 * Também guarda o registro (log) de cada ação, por 12 meses, e a chave de parada.
 */
object RoboSalaFuturo {
    private const val PREFS = "robo_sala_futuro"
    private const val CANAL = "robo_sala_futuro"
    private const val ANTES_DO_FIM = 5L * 60 * 1000
    private const val UM_ANO = 365L * 24 * 3600 * 1000

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** Recebe as tarefas do dia (lista JSON) e agenda o próximo alarme. */
    fun agendar(ctx: Context, json: String) {
        val novas = try { JSONArray(json) } catch (e: Exception) { return }
        prefs(ctx).edit().putString("tarefas", novas.toString()).apply()
        val mudou = relancarMudancas(ctx, novas)
        agendarProximo(ctx)
        if (mudou) android.os.Handler(android.os.Looper.getMainLooper()).post { disparar(ctx) }
    }

    /** O que identifica o lançamento de uma parte: faltosos (chamada) ou texto do registro. */
    private fun assinatura(t: JSONObject, parte: String): String =
        t.optString(if (parte == "chamada") "assinChamada" else "assinRegistro", "")

    /**
     * Pedido de 15/12: depois de lançada, se os faltosos ou o registro da aula mudaram no EdiProf,
     * lança de novo. Compara com a assinatura guardada na marca de feito (vem também de outro
     * aparelho). Marca sem assinatura (APK antigo) não é comparada; registro genérico também não.
     */
    private fun relancarMudancas(ctx: Context, novas: JSONArray): Boolean {
        val f = feitos(ctx)
        val em = feitosEm(ctx)
        var mudou = false
        for (i in 0 until novas.length()) {
            val t = novas.optJSONObject(i) ?: continue
            val id = t.optString("id")
            val estado = f.optJSONObject(id) ?: continue
            for (parte in listOf("chamada", "registro")) {
                if (!estado.optBoolean(parte)) continue
                val antes = em.optJSONObject("$id:$parte")?.optString("s", "") ?: ""
                val agora = assinatura(t, parte)
                if (antes.isEmpty() || agora.isEmpty() || antes == agora) continue
                refazer(ctx, id, parte, "mudou no EdiProf (" + (if (parte == "chamada") "faltosos" else "texto do registro") + ")")
                mudou = true
            }
        }
        return mudou
    }

    private fun feitos(ctx: Context): JSONObject =
        try { JSONObject(prefs(ctx).getString("feitos", "{}")) } catch (e: Exception) { JSONObject() }

    private fun horaEmMs(t: JSONObject, campo: String): Long {
        return try {
            val f = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US)
            f.parse(t.optString("data") + " " + t.optString(campo))?.time ?: 0L
        } catch (e: Exception) { 0L }
    }
    private fun fimEmMs(t: JSONObject) = horaEmMs(t, "fim")

    /**
     * Quando a aula pode ser lançada: na hora "libera" mandada pelo EdiProf (2 min depois do
     * início, pedido de 15/12); tarefas sem ela, 5 min antes do fim (pedido de 08/12).
     */
    private fun liberaEmMs(t: JSONObject): Long {
        if (t.optString("libera").isNotEmpty()) { val l = horaEmMs(t, "libera"); if (l != 0L) return l }
        val f = fimEmMs(t); return if (f == 0L) 0L else f - ANTES_DO_FIM
    }

    private fun liberadas(ctx: Context): JSONObject =
        try { JSONObject(prefs(ctx).getString("liberadas", "{}")) } catch (e: Exception) { JSONObject() }

    /**
     * O professor salvou a chamada no EdiProf: as aulas dessa turma nesse dia que já começaram
     * podem ser lançadas na hora, sem esperar o fim da aula.
     */
    fun liberar(ctx: Context, data: String, turmaId: String) {
        val l = liberadas(ctx)
        l.put(data + "_" + turmaId, System.currentTimeMillis())
        val limite = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date(System.currentTimeMillis() - 7L * 24 * 3600 * 1000))
        l.keys().asSequence().toList().forEach { if (it.take(10) < limite) l.remove(it) }
        prefs(ctx).edit().putString("liberadas", l.toString()).apply()
        log(ctx, "Chamada salva no EdiProf ($data): robô liberado para lançar já.")
    }

    /** Tarefas cuja aula já terminou e que ainda não foram concluídas. */
    fun pendentes(ctx: Context): JSONArray {
        val todas = try { JSONArray(prefs(ctx).getString("tarefas", "[]")) } catch (e: Exception) { JSONArray() }
        val f = feitos(ctx)
        val l = liberadas(ctx)
        val agora = System.currentTimeMillis()
        val out = JSONArray()
        for (i in 0 until todas.length()) {
            val t = todas.optJSONObject(i) ?: continue
            val libera = liberaEmMs(t)
            if (libera == 0L) continue
            val liberadaPeloEdi = l.has(t.optString("data") + "_" + t.optString("turmaId")) && horaEmMs(t, "inicio") <= agora
            if (libera > agora && !liberadaPeloEdi) continue
            val estado = f.optJSONObject(t.optString("id")) ?: JSONObject()
            if (estado.optBoolean("registro") && estado.optBoolean("chamada")) continue
            t.put("feito", estado)
            out.put(t)
        }
        return out
    }

    /** "8B 07:00" de uma aula, para avisos. */
    fun descreverAula(ctx: Context, id: String): String {
        val todas = try { JSONArray(prefs(ctx).getString("tarefas", "[]")) } catch (e: Exception) { JSONArray() }
        for (i in 0 until todas.length()) {
            val t = todas.optJSONObject(i) ?: continue
            if (t.optString("id") == id) return (t.optString("turma") + " " + t.optString("inicio")).trim()
        }
        return id.take(10)
    }

    /** Marca uma parte (registro ou chamada) da tarefa como concluída. */
    fun concluir(ctx: Context, id: String, parte: String) {
        val f = feitos(ctx)
        val e = f.optJSONObject(id) ?: JSONObject()
        e.put(parte, true)
        f.put(id, e)
        // Guarda o que foi lançado (faltosos / texto), para relançar se mudar no EdiProf.
        val todas = try { JSONArray(prefs(ctx).getString("tarefas", "[]")) } catch (x: Exception) { JSONArray() }
        var s = ""
        for (i in 0 until todas.length()) { val t = todas.optJSONObject(i) ?: continue; if (t.optString("id") == id) { s = assinatura(t, parte); break } }
        marcarParaEnviar(ctx, id, parte, true, s)
        // Só guarda as marcas dos últimos 30 dias.
        val limite = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date(System.currentTimeMillis() - 30L * 24 * 3600 * 1000))
        val chaves = f.keys().asSequence().toList()
        chaves.forEach { if (it.take(10) < limite) f.remove(it) }
        prefs(ctx).edit().putString("feitos", f.toString()).apply()
    }

    fun parado(ctx: Context) = prefs(ctx).getBoolean("parado", false) || pausado(ctx) || RoboSync.perdeuTrava

    // ---- Marcas compartilhadas entre aparelhos (RoboSync). Cada marca tem hora e aparelho;
    // a mais nova vale (assim "↺ refazer" num aparelho também vale no outro).

    private fun feitosEm(ctx: Context): JSONObject =
        try { JSONObject(prefs(ctx).getString("feitos_em", "{}")) } catch (e: Exception) { JSONObject() }

    private fun marcarParaEnviar(ctx: Context, id: String, parte: String, v: Boolean, s: String = "") {
        val agora = System.currentTimeMillis()
        val por = RoboSync.nome(ctx)
        val em = feitosEm(ctx)
        em.put("$id:$parte", JSONObject().put("v", v).put("em", agora).put("por", por).also { if (s.isNotEmpty()) it.put("s", s) })
        val limite = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date(agora - 30L * 24 * 3600 * 1000))
        em.keys().asSequence().toList().forEach { if (it.take(10) < limite) em.remove(it) }
        val fila = try { JSONArray(prefs(ctx).getString("feitos_fila", "[]")) } catch (e: Exception) { JSONArray() }
        fila.put(JSONObject().put("id", id).put("parte", parte).put("v", v).put("em", agora).put("por", por).also { if (s.isNotEmpty()) it.put("s", s) })
        while (fila.length() > 300) fila.remove(0)
        prefs(ctx).edit().putString("feitos_em", em.toString()).putString("feitos_fila", fila.toString()).apply()
    }

    /**
     * Marcas feitas antes da sincronização existir (ou sem hora): sobem uma vez, com hora
     * baixa, para que qualquer ação mais nova em outro aparelho continue valendo.
     */
    @Synchronized fun subirFeitosAntigos(ctx: Context) {
        if (prefs(ctx).getBoolean("feitos_antigos_subidos", false)) return
        val f = feitos(ctx)
        val em = feitosEm(ctx)
        val fila = feitosParaEnviar(ctx)
        val por = RoboSync.nome(ctx)
        f.keys().forEach { id ->
            val aula = f.optJSONObject(id) ?: return@forEach
            aula.keys().forEach { parte ->
                if (aula.optBoolean(parte) && !em.has("$id:$parte")) {
                    em.put("$id:$parte", JSONObject().put("v", true).put("em", 2L).put("por", por))
                    fila.put(JSONObject().put("id", id).put("parte", parte).put("v", true).put("em", 2L).put("por", por))
                }
            }
        }
        prefs(ctx).edit().putString("feitos_em", em.toString()).putString("feitos_fila", fila.toString())
            .putBoolean("feitos_antigos_subidos", true).apply()
    }

    @Synchronized fun feitosParaEnviar(ctx: Context): JSONArray =
        try { JSONArray(prefs(ctx).getString("feitos_fila", "[]")) } catch (e: Exception) { JSONArray() }

    /** Tira da fila as n primeiras marcas, já gravadas na nuvem. */
    @Synchronized fun feitosEnviados(ctx: Context, n: Int) {
        val fila = feitosParaEnviar(ctx)
        repeat(minOf(n, fila.length())) { fila.remove(0) }
        prefs(ctx).edit().putString("feitos_fila", fila.toString()).apply()
    }

    /** Junta as marcas da nuvem ({aula: {parte: {v, em, por}}}) com as daqui. */
    @Synchronized fun mesclarFeitos(ctx: Context, remotos: JSONObject) {
        val f = feitos(ctx)
        val em = feitosEm(ctx)
        var mudou = false
        remotos.keys().forEach { id ->
            val aula = remotos.optJSONObject(id) ?: return@forEach
            aula.keys().forEach { parte ->
                val m = aula.optJSONObject(parte) ?: return@forEach
                val chave = "$id:$parte"
                val local = em.optJSONObject(chave)
                val localEm = local?.optLong("em") ?: if (f.optJSONObject(id)?.optBoolean(parte) == true) 1L else 0L
                if (m.optLong("em") <= localEm) return@forEach
                val v = m.optBoolean("v")
                val e = f.optJSONObject(id) ?: JSONObject()
                if (v) e.put(parte, true) else e.remove(parte)
                if (e.length() > 0) f.put(id, e) else f.remove(id)
                em.put(chave, JSONObject().put("v", v).put("em", m.optLong("em")).put("por", m.optString("por"))
                    .also { if (m.optString("s").isNotEmpty()) it.put("s", m.optString("s")) })
                if (v && local?.optBoolean("v") != true) log(ctx, "✅ $parte da aula $id já lançada pelo aparelho " + m.optString("por") + ".")
                mudou = true
            }
        }
        if (mudou) {
            prefs(ctx).edit().putString("feitos", f.toString()).putString("feitos_em", em.toString()).apply()
            agendarProximo(ctx)
        }
    }

    /** Quem lançou cada parte (para o painel): {aula: {parte: nome do aparelho}}. */
    private fun feitosPor(ctx: Context): JSONObject {
        val em = feitosEm(ctx)
        val out = JSONObject()
        em.keys().forEach { k ->
            val m = em.optJSONObject(k) ?: return@forEach
            if (!m.optBoolean("v")) return@forEach
            val i = k.lastIndexOf(':'); if (i < 0) return@forEach
            val id = k.substring(0, i)
            (out.optJSONObject(id) ?: JSONObject().also { out.put(id, it) }).put(k.substring(i + 1), m.optString("por"))
        }
        return out
    }

    // ---- Notas (Avaliação): pedidos que o professor faz na aba Trabalhos do EdiProf.
    // tipo "ler": traz as notas de uma turma/bimestre; tipo "lancar": cadastra as atividades da
    // sugestão e lança as notas. Não dependem do horário da aula: rodam assim que pedidos.

    private fun pedidosNotas(ctx: Context): JSONArray =
        try { JSONArray(prefs(ctx).getString("notas_pedidos", "[]")) } catch (e: Exception) { JSONArray() }

    private fun resultadosNotasObj(ctx: Context): JSONObject =
        try { JSONObject(prefs(ctx).getString("notas_resultados", "{}")) } catch (e: Exception) { JSONObject() }

    /** Novo pedido de notas. Um pedido igual (mesmo tipo, turma e bimestre) substitui o anterior. */
    fun pedirNotas(ctx: Context, json: String) {
        val novo = try { JSONObject(json) } catch (e: Exception) { return }
        val lista = pedidosNotas(ctx)
        val out = JSONArray()
        for (i in 0 until lista.length()) {
            val o = lista.optJSONObject(i) ?: continue
            if (o.optString("tipo") == novo.optString("tipo") && o.optString("turmaId") == novo.optString("turmaId")
                && o.optString("bimestre") == novo.optString("bimestre")) continue
            out.put(o)
        }
        out.put(novo)
        prefs(ctx).edit().putString("notas_pedidos", out.toString()).apply()
        log(ctx, "Pedido de notas (" + novo.optString("tipo") + ") " + novo.optString("turma") + " " + novo.optString("disciplina") + ", " + novo.optString("bimestre") + "º bim.")
    }

    fun notasPendentes(ctx: Context): JSONArray = pedidosNotas(ctx)

    /** Marca o progresso de uma atividade do pedido (campo "cadastrada" ou "lancada"). */
    fun marcarNotas(ctx: Context, id: String, indice: Int, campo: String) {
        val lista = pedidosNotas(ctx)
        for (i in 0 until lista.length()) {
            val o = lista.optJSONObject(i) ?: continue
            if (o.optString("id") != id) continue
            o.optJSONArray("atividades")?.optJSONObject(indice)?.put(campo, true)
        }
        prefs(ctx).edit().putString("notas_pedidos", lista.toString()).apply()
    }

    /** Tira o pedido da fila e guarda o resultado para o EdiProf buscar. */
    fun concluirNotas(ctx: Context, id: String, resultado: String) {
        val lista = pedidosNotas(ctx)
        val out = JSONArray()
        var pedido: JSONObject? = null
        for (i in 0 until lista.length()) {
            val o = lista.optJSONObject(i) ?: continue
            if (o.optString("id") == id) pedido = o else out.put(o)
        }
        val r = resultadosNotasObj(ctx)
        val res = try { JSONObject(resultado) } catch (e: Exception) { JSONObject().put("erro", resultado) }
        if (pedido != null) res.put("pedido", pedido)
        res.put("em", System.currentTimeMillis())
        r.put(id, res)
        prefs(ctx).edit().putString("notas_pedidos", out.toString()).putString("notas_resultados", r.toString()).apply()
    }

    fun resultadosNotas(ctx: Context): String {
        val r = resultadosNotasObj(ctx)
        val out = JSONArray()
        r.keys().forEach { k -> r.optJSONObject(k)?.let { out.put(it.put("id", k)) } }
        return JSONObject().put("resultados", out).put("pendentes", pedidosNotas(ctx)).toString()
    }

    fun apagarResultadoNotas(ctx: Context, id: String) {
        val r = resultadosNotasObj(ctx)
        r.remove(id)
        prefs(ctx).edit().putString("notas_resultados", r.toString()).apply()
    }

    /** Cancela os pedidos de notas ainda na fila (painel do robô). */
    fun cancelarNotas(ctx: Context) {
        prefs(ctx).edit().putString("notas_pedidos", "[]").apply()
        log(ctx, "Pedidos de notas cancelados pelo professor.")
    }

    /** Há algo para o robô fazer agora: aula vencida ou pedido de notas. */
    fun temTrabalho(ctx: Context) = pendentes(ctx).length() > 0 || pedidosNotas(ctx).length() > 0

    /** Pausa geral (painel do robô): nenhum alarme nem botão lança até retomar. */
    fun pausado(ctx: Context) = prefs(ctx).getBoolean("pausado", false)
    fun pausar(ctx: Context, sim: Boolean) {
        val ed = prefs(ctx).edit().putBoolean("pausado", sim)
        if (!sim) ed.putBoolean("parado", false)
        ed.apply()
        log(ctx, if (sim) "⏸ Robô pausado pelo professor." else "▶️ Robô retomado pelo professor.")
        // Retomar já lança o que estava esperando (pedido de notas, aula vencida).
        if (sim) RoboServico.parar(ctx) else disparar(ctx)
    }

    /** Recomeçar: esquece as marcas de feito de HOJE, para a próxima rodada refazer tudo. */
    fun recomecarHoje(ctx: Context) {
        val f = feitos(ctx)
        val hoje = hojeIso()
        f.keys().asSequence().toList().forEach { id ->
            if (id.startsWith(hoje)) {
                f.optJSONObject(id)?.keys()?.asSequence()?.toList()?.forEach { parte -> marcarParaEnviar(ctx, id, parte, false) }
                f.remove(id)
            }
        }
        prefs(ctx).edit().putString("feitos", f.toString()).apply()
        log(ctx, "↺ Professor recomeçou as aulas de hoje.")
    }

    /** Refaz uma parte (chamada/registro) de uma aula. */
    fun refazer(ctx: Context, id: String, parte: String, motivo: String = "") {
        val f = feitos(ctx)
        f.optJSONObject(id)?.remove(parte)
        prefs(ctx).edit().putString("feitos", f.toString()).apply()
        marcarParaEnviar(ctx, id, parte, false)
        if (motivo.isEmpty()) log(ctx, "↺ Refazer $parte da aula $id.")
        else log(ctx, "↺ Lançar de novo $parte de " + descreverAula(ctx, id) + ": $motivo.")
    }

    /**
     * "Limpar" a tela do registro: só marca a partir de quando mostrar. O registro guardado
     * continua inteiro por 12 meses (condicionante do parecer da COEGD).
     */
    fun limparVisao(ctx: Context) { prefs(ctx).edit().putLong("log_visto_desde", System.currentTimeMillis()).apply() }

    /** Registro para o painel: linhas desde a última limpeza (ou todas, se todas=true), até 500. */
    fun logPainel(ctx: Context, todas: Boolean): String {
        val p = prefs(ctx)
        val desde = if (todas) 0L else p.getLong("log_visto_desde", 0L)
        val lista = try { JSONArray(p.getString("log", "[]")) } catch (e: Exception) { JSONArray() }
        val out = JSONArray()
        for (i in 0 until lista.length()) {
            val o = lista.optJSONObject(i) ?: continue
            if (o.optLong("em") >= desde) out.put(o)
        }
        while (out.length() > 500) out.remove(0)
        return out.toString()
    }
    fun parar(ctx: Context, sim: Boolean) { prefs(ctx).edit().putBoolean("parado", sim).apply() }

    /** Registro das ações (12 meses), uma linha por ação: "aaaa-mm-dd hh:mm:ss  texto". */
    fun log(ctx: Context, texto: String) {
        val p = prefs(ctx)
        val lista = try { JSONArray(p.getString("log", "[]")) } catch (e: Exception) { JSONArray() }
        lista.put(JSONObject().put("em", System.currentTimeMillis()).put("t", texto.take(300)))
        val corte = System.currentTimeMillis() - UM_ANO
        val resto = JSONArray()
        for (i in 0 until lista.length()) {
            val o = lista.optJSONObject(i) ?: continue
            if (o.optLong("em") >= corte) resto.put(o)
        }
        while (resto.length() > 5000) resto.remove(0)
        p.edit().putString("log", resto.toString()).apply()
    }

    /** Retratos da tela (diagnóstico) que o robô tira quando dá erro ou empaca: os 15 últimos. */
    fun diagnostico(ctx: Context, texto: String) {
        val p = prefs(ctx)
        val lista = try { JSONArray(p.getString("diags", "[]")) } catch (e: Exception) { JSONArray() }
        lista.put(JSONObject().put("em", System.currentTimeMillis()).put("t", texto.take(8000)))
        while (lista.length() > 15) lista.remove(0)
        p.edit().putString("diags", lista.toString()).apply()
        log(ctx, "🔎 diagnóstico: " + texto.lineSequence().drop(1).firstOrNull().orEmpty().take(200))
    }

    fun diagnosticos(ctx: Context): String = prefs(ctx).getString("diags", "[]") ?: "[]"

    /** Últimas linhas do registro, para o EdiProf mostrar no Perfil. */
    fun estado(ctx: Context): String {
        val p = prefs(ctx)
        val lista = try { JSONArray(p.getString("log", "[]")) } catch (e: Exception) { JSONArray() }
        val desde = p.getLong("log_visto_desde", 0L)
        val ultimas = JSONArray()
        for (i in maxOf(0, lista.length() - 30) until lista.length()) {
            val o = lista.optJSONObject(i) ?: continue
            if (o.optLong("em") >= desde) ultimas.put(o)
        }
        return JSONObject()
            .put("parado", prefs(ctx).getBoolean("parado", false))
            .put("pausado", pausado(ctx))
            .put("rodando", RoboServico.rodando)
            .put("totalLog", lista.length())
            .put("pendentes", pendentes(ctx).length())
            .put("notasPendentes", pedidosNotas(ctx).length())
            .put("feitos", feitos(ctx))
            .put("feitosPor", feitosPor(ctx))
            .put("aparelho", RoboSync.aparelho(ctx))
            .put("aparelhoNome", RoboSync.nome(ctx))
            .put("sincronizado", RoboSync.configurado(ctx))
            .put("esperando", prefs(ctx).getString("esperando", ""))
            .put("log", ultimas)
            .toString()
    }

    /** Agenda o alarme para o fim da próxima aula; se já há aula vencida pendente, toca já. */
    fun agendarProximo(ctx: Context) {
        val todas = try { JSONArray(prefs(ctx).getString("tarefas", "[]")) } catch (e: Exception) { JSONArray() }
        val f = feitos(ctx)
        val agora = System.currentTimeMillis()
        var proximo = Long.MAX_VALUE
        for (i in 0 until todas.length()) {
            val t = todas.optJSONObject(i) ?: continue
            val e = f.optJSONObject(t.optString("id")) ?: JSONObject()
            if (e.optBoolean("registro") && e.optBoolean("chamada")) continue
            val libera = liberaEmMs(t)
            if (libera > agora && libera < proximo) proximo = libera
        }
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = PendingIntent.getBroadcast(ctx, 7301, Intent(ctx, RoboAlarme::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        am.cancel(pi)
        if (proximo != Long.MAX_VALUE) {
            // 5 minutos antes do fim da aula. Alarme EXATO: além da hora certa, é o que permite ao
            // Android começar o serviço em segundo plano (com o celular bloqueado).
            val exato = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()
            if (exato) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, proximo + 5_000, pi)
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, proximo + 5_000, pi)
        }
    }

    /**
     * Outro aparelho está lançando: guarda quem é e agenda uma nova conferida para quando a vez
     * dele vencer. Se ele terminou, este não acha nada para fazer; se ele parou, este assume.
     */
    fun esperarOutro(ctx: Context, nome: String, quando: Long) {
        prefs(ctx).edit().putString("esperando", nome + "|" + quando).apply()
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = PendingIntent.getBroadcast(ctx, 7305, Intent(ctx, RoboAlarme::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val exato = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()
        if (exato) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, quando, pi)
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, quando, pi)
    }

    fun limparEspera(ctx: Context) { prefs(ctx).edit().remove("esperando").apply() }

    // Onde o script parou (o mesmo que ele guarda na página), fora da WebView: se for preciso
    // recriar a WebView ou começar outra rodada, ele continua dali (ex.: pente fino na turma 5,
    // em vez de voltar para a 1ª). Vale 2 h.
    fun guardarEstadoScript(ctx: Context, json: String) {
        prefs(ctx).edit().putString("estado_script", json).putLong("estado_script_em", System.currentTimeMillis()).apply()
    }
    /** Rodada que começa agora é a retomada agendada por agendarRetomada? (lê e apaga a marca) */
    fun ehRetomada(ctx: Context): Boolean {
        val p = prefs(ctx)
        val ate = p.getLong("retomar_ate", 0)
        p.edit().remove("retomar_ate").apply()
        return System.currentTimeMillis() < ate
    }
    fun lerEstadoScript(ctx: Context): String {
        val p = prefs(ctx)
        if (System.currentTimeMillis() - p.getLong("estado_script_em", 0) > 2 * 3600_000L) return ""
        return p.getString("estado_script", "") ?: ""
    }

    /**
     * Rodada que travou e não voltou nem recarregando: outra rodada sozinha daqui a [minutos],
     * até 3 vezes em 2 h (para não ficar num ciclo se a Sala do Futuro estiver fora do ar).
     * Devolve a hora (ms) da nova tentativa, ou 0 se já tentou demais.
     */
    fun agendarRetomada(ctx: Context, minutos: Int): Long {
        val agora = System.currentTimeMillis()
        val p = prefs(ctx)
        val antes = (p.getString("retomadas", "") ?: "").split(",").mapNotNull { it.toLongOrNull() }.filter { agora - it < 2 * 3600_000L }
        if (antes.size >= 3) return 0
        p.edit().putString("retomadas", (antes + agora).joinToString(",")).apply()
        val quando = agora + minutos * 60_000L
        p.edit().putLong("retomar_ate", quando + 15 * 60_000L).apply()
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = PendingIntent.getBroadcast(ctx, 7306, Intent(ctx, RoboAlarme::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val exato = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()
        if (exato) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, quando, pi)
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, quando, pi)
        return quando
    }

    /** Abre a Sala do Futuro em modo executar; se o Android barrar, avisa por notificação. */
    fun disparar(ctx: Context) {
        // O ⛔ da notificação para só a rodada em curso; quem segura os próximos é a pausa.
        if (pausado(ctx) || !temTrabalho(ctx) || (RoboSync.outroLanca(ctx) != null && pedidosNotas(ctx).length() == 0)) { agendarProximo(ctx); return }
        try {
            RoboServico.iniciar(ctx)
        } catch (e: Exception) {
            // Android barrou começar em segundo plano: avisa, e um toque abre a tela (que liga o robô).
            log(ctx, "Android não deixou começar sozinho: ${e.javaClass.simpleName}")
            notificar(ctx, Intent(ctx, SalaFuturoActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
        agendarProximo(ctx)
    }

    private fun notificar(ctx: Context, abrir: Intent) {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(NotificationChannel(CANAL, "Robô da Sala do Futuro", NotificationManager.IMPORTANCE_HIGH))
        }
        val n = pendentes(ctx).length()
        val pi = PendingIntent.getActivity(ctx, 7302, abrir, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notif = NotificationCompat.Builder(ctx, CANAL)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("Robô da Sala do Futuro")
            .setContentText("$n aula(s) para lançar. Toque se a tela não abriu sozinha.")
            .setContentIntent(pi)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build()
        nm.notify(7303, notif)
    }

    fun hojeIso(): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Calendar.getInstance().time)
}

/** Alarme do fim da aula. */
class RoboAlarme : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        RoboSalaFuturo.disparar(ctx)
    }
}

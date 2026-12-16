#!/usr/bin/env python3
"""Situação do robô da Sala do Futuro, lida DE FORA do app (pedido do professor, 16/12/2026).

Lê os documentos públicos que o app grava no Firestore (só leitura, nada é alterado):
  system/robo_sync_<uid>              aparelhos (situação, visto), feitos e agenda por dia
  system/robo_log_<uid>_<aparelho>    últimas ações de cada aparelho

Uso:
  python3 status-robo.py <uid> [AAAA-MM-DD] [--json]

A chave de API do Firebase (pública, a mesma do site) vem da variável EDIPROF_API_KEY ou,
sem ela, é lida do core.js do site. Só usa a biblioteca padrão do Python.
"""
import datetime as dt
import json
import os
import re
import sys
import urllib.request

PROJETO = 'profsis3'
SITE_CORE = 'https://ediprof.vercel.app/core.js'
FUSO = dt.timezone(dt.timedelta(hours=-3))  # São Paulo, sem horário de verão
BASE = f'https://firestore.googleapis.com/v1/projects/{PROJETO}/databases/(default)/documents/system/'
PARADO_MS = 5 * 60 * 1000  # "rodando" sem sinal há mais que isso = travou ou foi fechado


def chave():
    k = os.environ.get('EDIPROF_API_KEY', '').strip()
    if k:
        return k
    with urllib.request.urlopen(SITE_CORE, timeout=20) as r:
        m = re.search(r'apiKey:\s*"([^"]+)"', r.read().decode('utf-8', 'replace'))
    if not m:
        sys.exit('Não achei a chave no core.js do site; defina EDIPROF_API_KEY.')
    return m.group(1)


def ler(doc, k):
    try:
        with urllib.request.urlopen(BASE + doc + '?key=' + k, timeout=20) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise


def valor(v):
    if v is None:
        return None
    if 'mapValue' in v:
        return {a: valor(b) for a, b in v['mapValue'].get('fields', {}).items()}
    if 'arrayValue' in v:
        return [valor(x) for x in v['arrayValue'].get('values', [])]
    if 'integerValue' in v:
        return int(v['integerValue'])
    for t in ('stringValue', 'booleanValue', 'doubleValue', 'timestampValue'):
        if t in v:
            return v[t]
    return None


def campos(doc):
    return {a: valor(b) for a, b in (doc or {}).get('fields', {}).items()}


def hora(ms):
    return dt.datetime.fromtimestamp(ms / 1000, FUSO) if ms else None


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if not args:
        sys.exit(__doc__)
    uid = args[0]
    dia = args[1] if len(args) > 1 else dt.datetime.now(FUSO).strftime('%Y-%m-%d')
    k = chave()
    sync = campos(ler('robo_sync_' + uid, k))
    agora = dt.datetime.now(FUSO)

    aparelhos = []
    logs = []
    for aid, a in (sync.get('aparelhos') or {}).items():
        visto = hora(a.get('visto'))
        parado = bool(a.get('rodando')) and (agora - visto).total_seconds() * 1000 > PARADO_MS if visto else False
        aparelhos.append({'id': aid, 'nome': a.get('nome'), 'versao': a.get('versao'),
                          'visto': visto.isoformat() if visto else None, 'situacao': a.get('situacao'),
                          'rodando': bool(a.get('rodando')) and not parado, 'semSinal': parado,
                          'erro': a.get('erro') or ''})
        lg = campos(ler(f'robo_log_{uid}_{aid}', k))
        try:
            itens = json.loads(lg.get('itens') or '[]')
        except ValueError:
            itens = []
        for x in itens:
            h = hora(x.get('em'))
            if h and h.strftime('%Y-%m-%d') == dia:
                logs.append({'em': h, 'aparelho': a.get('nome') or aid, 't': x.get('t', '')})
    logs.sort(key=lambda x: x['em'])

    feitos = sync.get('feitos') or {}
    agenda = ((sync.get('agenda') or {}).get(dia) or {}).get('aulas')
    falhas = {}
    for x in logs:  # "FALHA chamada <id>: motivo" (a última de cada parte vale)
        m = re.match(r'FALHA (chamada|registro) (\S+): (.*)', x['t'])
        if m:
            falhas[(m.group(2), m.group(1))] = (x['em'], m.group(3))
    ids = [a['id'] for a in agenda] if agenda is not None else sorted(i for i in feitos if i.startswith(dia + '_'))
    nomes = {a['id']: a for a in (agenda or [])}
    aulas = []
    for i in ids:
        a = nomes.get(i, {})
        item = {'id': i, 'turma': a.get('turma', '?'), 'inicio': a.get('inicio', ''), 'fim': a.get('fim', '')}
        for parte in ('chamada', 'registro'):
            f = (feitos.get(i) or {}).get(parte) or {}
            falha = falhas.get((i, parte))
            if f.get('v') is True and not (falha and hora(f.get('em')) and falha[0] > hora(f['em'])):
                item[parte] = {'estado': 'feito', 'em': hora(f.get('em')).isoformat() if f.get('em') else None, 'por': f.get('por')}
            elif falha:
                item[parte] = {'estado': 'falhou', 'em': falha[0].isoformat(), 'motivo': falha[1]}
            else:
                item[parte] = {'estado': 'pendente'}
        aulas.append(item)

    saida = {'dia': dia, 'consultado': agora.isoformat(), 'agendaPublicada': agenda is not None,
             'aparelhos': aparelhos, 'aulas': aulas,
             'ultimasAcoes': [{'em': x['em'].isoformat(), 'aparelho': x['aparelho'], 't': x['t']} for x in logs[-15:]]}
    if '--json' in sys.argv:
        print(json.dumps(saida, ensure_ascii=False, indent=1))
        return

    print(f'Robô Sala do Futuro — {dia} (consultado {agora:%d/%m %H:%M})')
    print('\nAparelhos:')
    for a in aparelhos:
        v = dt.datetime.fromisoformat(a['visto']).strftime('%d/%m %H:%M') if a['visto'] else '?'
        extra = ' ⚠️ diz que está rodando mas está sem sinal' if a['semSinal'] else ''
        print(f"  - {a['nome']} ({a['versao']}), visto {v}: {a['situacao']}{extra}" + (f" | última falha: {a['erro']}" if a['erro'] else ''))
    sim = {'feito': '✅', 'falhou': '❌', 'pendente': '⏳'}
    print('\nAulas do dia' + ('' if agenda is not None else ' (agenda ainda não publicada: só as que já têm marca)') + ':')
    if not aulas:
        print('  nenhuma')
    for a in aulas:
        def p(parte):
            e = a[parte]
            s = sim[e['estado']] + ' ' + parte
            if e['estado'] == 'feito' and e.get('em'):
                s += ' ' + dt.datetime.fromisoformat(e['em']).strftime('%H:%M')
            if e['estado'] == 'falhou':
                s += f" ({e['motivo']})"
            return s
        print(f"  - {a['turma']} {a['inicio']}: {p('chamada')} · {p('registro')}")
    print('\nÚltimas ações:')
    for x in logs[-15:]:
        print(f"  {x['em']:%H:%M} [{x['aparelho']}] {x['t'][:160]}")


if __name__ == '__main__':
    main()

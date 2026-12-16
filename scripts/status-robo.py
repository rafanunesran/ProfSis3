#!/usr/bin/env python3
"""Situação do robô da Sala do Futuro, lida DE FORA do app (pedido do professor, 16/12/2026).

Desde 16/12 os dados do robô não são públicos: quem lê é o servidor do EdiProf, com uma
CHAVE que o professor gera no Perfil (Robô da Sala do Futuro > Assistentes autorizados) e
pode revogar quando quiser.

Uso:
  EDIPROF_CHAVE=edi_... python3 status-robo.py [AAAA-MM-DD] [--json] [--filtro=7A]

Só usa a biblioteca padrão do Python.
"""
import os
import sys
import urllib.parse
import urllib.request

SERVIDOR = os.environ.get('EDIPROF_SERVIDOR', 'https://profsis3.vercel.app').rstrip('/')


def main():
    chave = os.environ.get('EDIPROF_CHAVE', '').strip()
    if not chave:
        sys.exit('Defina EDIPROF_CHAVE com a chave gerada no Perfil do EdiProf.')
    q = {}
    for a in sys.argv[1:]:
        if a == '--json':
            continue
        if a.startswith('--filtro='):
            q['filtro'] = a.split('=', 1)[1]
            q['limite'] = '400'
        else:
            q['dia'] = a
    if '--json' not in sys.argv:
        q['formato'] = 'texto'
    req = urllib.request.Request(SERVIDOR + '/robo/status?' + urllib.parse.urlencode(q),
                                 headers={'Authorization': 'Bearer ' + chave})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            print(r.read().decode('utf-8'))
    except urllib.error.HTTPError as e:
        sys.exit(f'O servidor recusou ({e.code}): {e.read().decode("utf-8", "replace")[:300]}')


if __name__ == '__main__':
    main()

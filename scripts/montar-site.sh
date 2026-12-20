#!/usr/bin/env bash
# Monta a pasta _site/ só com os arquivos do site.
# Usado por DOIS lugares, para os dois sites ficarem iguais:
#   - .github/workflows/deploy.yml (GitHub Pages)
#   - vercel.json (Vercel, "buildCommand")
# A lista e' EXPLICITA de proposito: subir o repositorio inteiro ja publicou, no passado,
# coisas que nunca deveriam estar no ar (codigo de robo/RPA sobre os sistemas da SEDUC, dump de
# tela da Sala do Futuro, planilhas internas). Ao adicionar um arquivo novo ao site, inclua-o aqui.
set -e
cd "$(dirname "$0")/.."
rm -rf _site
mkdir -p _site
cp .nojekyll _site/
cp index.html Agenda.html documentacao.html termos.html _site/
cp ref_agenda.html ref_auth.html ref_dashboard.html ref_turmas.html _site/
cp app.js admin.js core.js gestor.js biblioteca.js ia_estagiario.js _site/
cp shared.js feriados.js anoletivo.js virada_ano.js google-calendar.js sw.js _site/
cp localdb.js migracao.js cripto.js espacos.js terminais.js resgate.js _site/
cp listaescola.js assinatura.js financeiro.js icones.js ux.js _site/
cp ferramentas.js pdf_operacoes.js pdf_ferramentas.js _site/
cp ampliar_operacoes.js ampliar.js _site/
cp img_operacoes.js img.js _site/
cp poster_operacoes.js poster.js _site/
cp video_operacoes.js video.js _site/
cp montagem_operacoes.js montagem.js _site/
cp quiz_operacoes.js quiz.js jogar.html _site/
cp importar_notas_operacoes.js importar_notas.js _site/
cp entregas_operacoes.js entregas.js entregas_worker.js baixar_no_app.js _site/
cp atelie_operacoes.js atelie.js _site/
cp acompanhamento_operacoes.js acompanhamento.js _site/
cp equipamentos_operacoes.js equipamentos.js equipamento.html _site/
cp tutoriais.js controle.js controle_pente.js controle_dias.js assistentes.js mudanca_endereco.js avisos_ia.js mapao.js genero_texto.js tutoria_lote.js _site/
# A PASTA assinatura/ (webhook do Mercado Pago) NAO vai para o site:
# e' codigo de servidor, roda no Cloudflare Worker e nao tem o que fazer no navegador.
cp styles.css manifest.webmanifest _site/
# Scripts do robô do app Android: o app baixa daqui a cada rodada (RoboScript.kt), para que
# correções de tela saiam sem APK novo. São os mesmos arquivos que já vão dentro do APK público.
mkdir -p _site/robo
cp app-android/android/app/src/main/assets/robo/sala-futuro-acoes.js app-android/android/app/src/main/assets/robo/etiquetas-notas.js _site/robo/
cp -r resources Docs _site/
# O APK so existe quando o GitHub Actions conseguiu compila-lo.
if [ -d app-android/dist ]; then
  mkdir -p _site/app-android
  cp -r app-android/dist _site/app-android/dist
elif [ -n "$VERCEL" ]; then
  # Na Vercel nao da para compilar o APK (nao tem Android SDK). Entao copiamos o ultimo APK
  # que o GitHub Actions publicou no github.io, para que o app tambem se atualize pelo
  # endereco da Vercel (o github.io e' bloqueado no wi-fi de muitas escolas). O version.json
  # e o APK vem do MESMO lugar, entao sempre combinam; so' o apkUrl e' trocado para a Vercel.
  # Se o download falhar, o site e' publicado mesmo assim (sem o APK desta vez).
  ORIGEM_APK="https://rafanunesran.github.io/ProfSis3/app-android/dist"
  DESTINO_APK="https://ediprof.vercel.app/app-android/dist"
  TMP_APK="$(mktemp -d)"
  # O GitHub Actions leva uns 3 a 5 min para compilar o APK deste mesmo commit. Se a Vercel
  # copiar antes, publica o APK ANTERIOR (o app nao recebe a versao nova). Entao espera, ate
  # 20 min (a publicacao do GitHub Pages as vezes falha e precisa ser refeita), o version.json
  # do github.io trazer este commit (siteCommit). Passou disso, copia o
  # que houver (o proximo commit corrige).
  if [ -n "${VERCEL_GIT_COMMIT_SHA:-}" ]; then
    for i in $(seq 1 120); do
      if curl -fsSL "$ORIGEM_APK/version.json?t=$i" 2>/dev/null | grep -q "\"siteCommit\": \"$VERCEL_GIT_COMMIT_SHA\""; then
        echo "github.io ja tem o APK deste commit."; break
      fi
      [ "$i" = 1 ] && echo "Esperando o github.io publicar o APK deste commit..."
      sleep 10
    done
  fi
  if curl -fsSL --retry 3 -o "$TMP_APK/version.json" "$ORIGEM_APK/version.json" \
     && curl -fsSL --retry 3 -o "$TMP_APK/profsis3-debug.apk" "$ORIGEM_APK/profsis3-debug.apk" \
     && grep -q '"versionCode"' "$TMP_APK/version.json" \
     && [ "$(head -c 2 "$TMP_APK/profsis3-debug.apk")" = "PK" ]; then
    sed -i "s#$ORIGEM_APK/profsis3-debug.apk#$DESTINO_APK/profsis3-debug.apk#" "$TMP_APK/version.json"
    mkdir -p _site/app-android/dist
    cp "$TMP_APK/version.json" "$TMP_APK/profsis3-debug.apk" _site/app-android/dist/
    echo "APK copiado do github.io: $(cat _site/app-android/dist/version.json)"
  else
    echo "Nao deu para copiar o APK do github.io - publicando o site sem ele desta vez."
  fi
  rm -rf "$TMP_APK"
fi
# Instalador do app Windows (app-windows/dist, montado pelo GitHub Actions no Windows).
if [ -f app-windows/dist/latest.yml ]; then
  mkdir -p _site/app-windows
  cp -r app-windows/dist _site/app-windows/dist
elif [ -n "$VERCEL" ]; then
  # Mesmo caminho do APK: a Vercel copia do github.io (o wi-fi da escola bloqueia o GitHub, o
  # app Windows baixa as atualizacoes da Vercel). A espera pelo commit ja foi feita acima (o
  # APK e o instalador saem no mesmo deploy do Pages); aqui so confere o version.json.
  ORIGEM_WIN="https://rafanunesran.github.io/ProfSis3/app-windows/dist"
  TMP_WIN="$(mktemp -d)"
  if curl -fsSL --retry 3 -o "$TMP_WIN/latest.yml" "$ORIGEM_WIN/latest.yml" \
     && curl -fsSL --retry 3 -o "$TMP_WIN/version.json" "$ORIGEM_WIN/version.json" \
     && curl -fsSL --retry 3 -o "$TMP_WIN/EdiProf-Setup.exe" "$ORIGEM_WIN/EdiProf-Setup.exe" \
     && grep -q 'sha512' "$TMP_WIN/latest.yml" \
     && [ "$(head -c 2 "$TMP_WIN/EdiProf-Setup.exe")" = "MZ" ]; then
    curl -fsSL --retry 3 -o "$TMP_WIN/EdiProf-Setup.exe.blockmap" "$ORIGEM_WIN/EdiProf-Setup.exe.blockmap" || rm -f "$TMP_WIN/EdiProf-Setup.exe.blockmap"
    mkdir -p _site/app-windows/dist
    cp "$TMP_WIN"/* _site/app-windows/dist/
    echo "Instalador Windows copiado do github.io: $(cat _site/app-windows/dist/version.json)"
  else
    echo "Nao deu para copiar o instalador Windows do github.io - publicando o site sem ele desta vez."
  fi
  rm -rf "$TMP_WIN"
fi
echo "Conteudo publicado:"
find _site -maxdepth 2 -type f | sort

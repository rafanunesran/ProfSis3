// ============================================================================
//  ENTREGAS COM ETIQUETA — lógica pura (sem tela)
// ----------------------------------------------------------------------------
//  Roda no navegador, dentro do worker que lê as fotos (entregas_worker.js) e no
//  Node (testes/teste-entregas-etiquetas.js). Não toca em `data` nem no DOM.
//
//  A etiqueta: QR à esquerda (estudante + atividade), nome e atividade à direita
//  e 12 bolinhas de nota (0 a 10 e EB = em branco). O professor pinta a bolinha.
//  Tudo é desenhado em "unidades de QR" (lado do QR = 1), então as bolinhas são
//  achadas na foto a partir dos 4 cantos do QR, em qualquer ângulo ou distância.
// ============================================================================

(function (raiz) {
    'use strict';

    // ---- Geometria da etiqueta (unidades do QR; u para a direita, v para baixo) ----
    const LAYOUT = {
        largura: 2.66,           // largura total (QR + texto/bolinhas)
        textoU: 1.12,            // onde começa o texto
        raio: 0.085,             // raio das bolinhas
        linhasV: [0.55, 0.84],   // centro das 2 fileiras de bolinhas
        porLinha: 6,
        valores: ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'EB']
    };
    const PASSO_U = (LAYOUT.largura - LAYOUT.textoU - 2 * LAYOUT.raio) / (LAYOUT.porLinha - 1);

    function centroBolinha(i) {
        return {
            u: LAYOUT.textoU + LAYOUT.raio + (i % LAYOUT.porLinha) * PASSO_U,
            v: LAYOUT.linhasV[Math.floor(i / LAYOUT.porLinha)]
        };
    }

    // ---- Código do QR ----
    // E1|P|<id da atividade>|<id do estudante>   P = pesquisa/atividade, C = compensação, A = advertência
    const TIPOS = { P: 'pesquisa', C: 'compensacao', A: 'advertencia' };

    function montarCodigo(tipo, ref, idEstudante) {
        const letra = Object.keys(TIPOS).find(k => k === tipo || TIPOS[k] === tipo);
        if (!letra) throw new Error('tipo de etiqueta desconhecido: ' + tipo);
        const limpa = s => String(s == null ? '' : s).replace(/\|/g, '/');
        return ['E1', letra, limpa(ref), limpa(idEstudante)].join('|');
    }

    function lerCodigo(texto) {
        const p = String(texto || '').trim().split('|');
        if (p.length !== 4 || p[0] !== 'E1' || !TIPOS[p[1]] || !p[3]) return null;
        return { tipo: TIPOS[p[1]], letra: p[1], ref: p[2], idEstudante: p[3], codigo: p.join('|') };
    }

    // ---- Folha Pimaco A4356: 3 x 11 etiquetas de 63,5 x 25,4 mm em A4 ----
    const PIMACO_A4356 = {
        nome: 'Pimaco A4356 (63,5 × 25,4 mm, 33 por folha)',
        pagina: [210, 297], colunas: 3, linhas: 11,
        larg: 63.5, alt: 25.4, margemEsq: 7.25, margemSup: 8.8, vaoH: 2.5, vaoV: 0,
        qr: 21, recuo: 2.6
    };

    const MM = 72 / 25.4;

    // Texto que cabe numa largura (fonte do pdf-lib).
    function caber(texto, fonte, tam, larguraMax) {
        let t = String(texto || '');
        if (fonte.widthOfTextAtSize(t, tam) <= larguraMax) return t;
        while (t.length > 2 && fonte.widthOfTextAtSize(t + '…', tam) > larguraMax) t = t.slice(0, -1);
        return t.trimEnd() + '…';
    }

    // A fonte padrão do PDF (WinAnsi) não tem todos os caracteres: troca o que não der.
    function textoSeguro(t) {
        return String(t || '').normalize('NFC').replace(/[^\x20-\x7E -ÿ·–—…º]/g, '');
    }

    // Papéis de impressão. Pimaco: folha A4 com 33. Os demais: uma etiqueta por página do
    // tamanho do papel da impressora térmica (o app da impressora, ex. RawBT, imprime o PDF).
    const FORMATOS = {
        pimaco:   { nome: 'Folha A4 Pimaco A4356 (33 por folha)', folha: true },
        rolo58:   { nome: 'Térmica 58 mm (rolo contínuo)', larg: 58, alt: 24, margem: 5, rolo: true },
        rolo80:   { nome: 'Térmica 80 mm (rolo contínuo)', larg: 80, alt: 30, margem: 4, rolo: true },
        etq60x40: { nome: 'Etiqueta térmica 60 × 40 mm', larg: 60, alt: 40, margem: 2 },
        etq50x30: { nome: 'Etiqueta térmica 50 × 30 mm', larg: 50, alt: 30, margem: 1.5 },
        etq40x30: { nome: 'Etiqueta térmica 40 × 30 mm', larg: 40, alt: 30, margem: 1.2 }
    };

    /**
     * Gera o PDF das etiquetas.
     * itens: [{ codigo, nome, linha2 }]
     * libs: { PDFLib, qrcode }  (pdf-lib e qrcode-generator)
     * opcoes: { formato: chave de FORMATOS (padrão pimaco), inicio: 1ª etiqueta livre na folha Pimaco (1..33) }
     */
    async function gerarPdfEtiquetas(itens, libs, opcoes) {
        const { PDFDocument, StandardFonts, rgb } = libs.PDFLib;
        const formato = FORMATOS[(opcoes && opcoes.formato) || 'pimaco'] || FORMATOS.pimaco;
        const F = PIMACO_A4356;
        const porFolha = F.colunas * F.linhas;
        const inicio = Math.max(1, Math.min(porFolha, parseInt((opcoes && opcoes.inicio) || 1, 10) || 1)) - 1;
        const doc = await PDFDocument.create();
        doc.setTitle('Etiquetas de entrega');
        const fonte = await doc.embedFont(StandardFonts.Helvetica);
        const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
        const preto = rgb(0, 0, 0), cinza = rgb(0.55, 0.55, 0.55);
        let pagina = null;

        // Uma etiqueta com o QR de lado q (pontos) e o topo do QR em (x0, yTopo).
        const desenhar = (item, x0, yTopo, q) => {
            const qr = libs.qrcode(0, 'M');
            qr.addData(item.codigo);
            qr.make();
            const nMod = qr.getModuleCount();
            const m = q / nMod;
            for (let r = 0; r < nMod; r++) {
                for (let c = 0; c < nMod; c++) {
                    if (!qr.isDark(r, c)) continue;
                    let c2 = c;
                    while (c2 + 1 < nMod && qr.isDark(r, c2 + 1)) c2++;
                    pagina.drawRectangle({ x: x0 + c * m, y: yTopo - (r + 1) * m, width: (c2 - c + 1) * m + 0.05, height: m + 0.05, color: preto });
                    c = c2;
                }
            }
            const xt = x0 + LAYOUT.textoU * q;
            const largTexto = (LAYOUT.largura - LAYOUT.textoU) * q;
            const t1 = 0.135 * q, t2 = 0.105 * q;
            pagina.drawText(caber(textoSeguro(item.nome), negrito, t1, largTexto), { x: xt, y: yTopo - t1 * 0.85, size: t1, font: negrito, color: preto });
            pagina.drawText(caber(textoSeguro(item.linha2), fonte, t2, largTexto), { x: xt, y: yTopo - t1 * 0.85 - t2 * 1.3, size: t2, font: fonte, color: preto });
            LAYOUT.valores.forEach((v, i) => {
                const c = centroBolinha(i);
                const cx = x0 + c.u * q, cy = yTopo - c.v * q, r = LAYOUT.raio * q;
                pagina.drawCircle({ x: cx, y: cy, size: r, borderColor: preto, borderWidth: Math.max(0.5, 0.03 * q / MM) });
                const tam = r * (v.length > 1 ? 0.8 : 1.0);
                const w = fonte.widthOfTextAtSize(v, tam);
                pagina.drawText(v, { x: cx - w / 2, y: cy - tam * 0.35, size: tam, font: fonte, color: formato.folha ? cinza : rgb(0.35, 0.35, 0.35) });
            });
        };

        itens.forEach((item, n) => {
            if (formato.folha) {
                const pos = inicio + n;
                const k = pos % porFolha;
                if (!pagina || k === 0) pagina = doc.addPage([F.pagina[0] * MM, F.pagina[1] * MM]);
                const col = k % F.colunas, lin = Math.floor(k / F.colunas);
                const x0 = (F.margemEsq + col * (F.larg + F.vaoH) + F.recuo) * MM;
                const topoEtq = F.pagina[1] - F.margemSup - lin * (F.alt + F.vaoV);
                desenhar(item, x0, (topoEtq - (F.alt - F.qr) / 2) * MM, F.qr * MM);
            } else {
                // Uma etiqueta por página, centrada, do maior tamanho que cabe.
                pagina = doc.addPage([formato.larg * MM, formato.alt * MM]);
                const q = Math.min((formato.larg - 2 * formato.margem) / LAYOUT.largura, formato.alt - 2 * formato.margem);
                const x0 = (formato.larg - q * LAYOUT.largura) / 2;
                const yTopo = formato.alt - (formato.alt - q) / 2;
                desenhar(item, x0 * MM, yTopo * MM, q * MM);
            }
        });
        return doc.save();
    }

    // ---- Cartões de agendamento da tutoria (só texto, sem QR) ----
    // cartoes: [{ nome, turma, horarios: ['Seg 16/02 às 10:00', ...], rodape? }]
    // Mesmo papel das etiquetas: Pimaco A4356 (33 por folha) ou térmica (um por página).
    async function gerarPdfCartoes(cartoes, libs, opcoes) {
        const { PDFDocument, StandardFonts, rgb } = libs.PDFLib;
        const formato = FORMATOS[(opcoes && opcoes.formato) || 'pimaco'] || FORMATOS.pimaco;
        const F = PIMACO_A4356;
        const porFolha = F.colunas * F.linhas;
        const inicio = Math.max(1, Math.min(porFolha, parseInt((opcoes && opcoes.inicio) || 1, 10) || 1)) - 1;
        const doc = await PDFDocument.create();
        doc.setTitle('Cartões de agendamento');
        const fonte = await doc.embedFont(StandardFonts.Helvetica);
        const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
        const preto = rgb(0, 0, 0), cinza = rgb(0.4, 0.4, 0.4);
        let pagina = null;

        // Cartão na caixa (x, yTopo, larg, alt) em pontos.
        const desenhar = (c, x, yTopo, larg, alt) => {
            const horarios = (c.horarios || []).slice(0, 3);
            // tamanhos pensados para 25 mm de altura; crescem no papel maior
            const esc = Math.max(0.8, Math.min(1.8, alt / (25 * MM), larg / (60 * MM)));
            const tNome = 9 * esc, tPeq = 6.5 * esc, tHora = 8 * esc;
            const linhas = [
                { t: c.nome, f: negrito, s: tNome, cor: preto },
                { t: (c.turma ? 'Turma ' + c.turma + '  -  ' : '') + (c.titulo || 'Tutoria: próximos atendimentos'), f: fonte, s: tPeq, cor: cinza },
                ...(horarios.length ? horarios : ['(sem horário marcado)']).map(h => ({ t: h, f: negrito, s: tHora, cor: preto }))
            ];
            if (c.rodape) linhas.push({ t: c.rodape, f: fonte, s: tPeq, cor: cinza });
            const alturaTotal = linhas.reduce((a, l) => a + l.s * 1.22, 0);
            let y = yTopo - Math.max(0, (alt - alturaTotal) / 2);
            linhas.forEach(l => {
                y -= l.s * 1.0;
                pagina.drawText(caber(textoSeguro(l.t), l.f, l.s, larg), { x, y, size: l.s, font: l.f, color: l.cor });
                y -= l.s * 0.22;
            });
        };

        cartoes.forEach((c, n) => {
            if (formato.folha) {
                const k = (inicio + n) % porFolha;
                if (!pagina || k === 0) pagina = doc.addPage([F.pagina[0] * MM, F.pagina[1] * MM]);
                const col = k % F.colunas, lin = Math.floor(k / F.colunas);
                const pad = 2.6;
                const x0 = F.margemEsq + col * (F.larg + F.vaoH) + pad;
                const topo = F.pagina[1] - F.margemSup - lin * (F.alt + F.vaoV) - 1.2;
                desenhar(c, x0 * MM, topo * MM, (F.larg - 2 * pad) * MM, (F.alt - 2.4) * MM);
            } else {
                // rolo contínuo: cartão um pouco mais alto que a etiqueta
                const alt = formato.rolo ? Math.max(formato.alt, 32) : formato.alt;
                pagina = doc.addPage([formato.larg * MM, alt * MM]);
                const m = Math.max(formato.margem, 2);
                desenhar(c, m * MM, (alt - m) * MM, (formato.larg - 2 * m) * MM, (alt - 2 * m) * MM);
            }
        });
        return doc.save();
    }

    // ---- Leitura da foto ----

    // Homografia que leva o quadrado unitário (0,0)(1,0)(1,1)(0,1) aos 4 cantos do QR.
    function homografia(cantos) {
        const [p0, p1, p2, p3] = cantos; // topo-esq, topo-dir, baixo-dir, baixo-esq
        const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dx3 = p0.x - p1.x + p2.x - p3.x;
        const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, dy3 = p0.y - p1.y + p2.y - p3.y;
        let g = 0, h = 0;
        const det = dx1 * dy2 - dx2 * dy1;
        if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
            g = (dx3 * dy2 - dx2 * dy3) / det;
            h = (dx1 * dy3 - dx3 * dy1) / det;
        }
        const a = p1.x - p0.x + g * p1.x, b = p3.x - p0.x + h * p3.x, c = p0.x;
        const d = p1.y - p0.y + g * p1.y, e = p3.y - p0.y + h * p3.y, f = p0.y;
        return (u, v) => {
            const w = g * u + h * v + 1;
            return { x: (a * u + b * v + c) / w, y: (d * u + e * v + f) / w };
        };
    }

    function cinzaEm(img, x, y) {
        const xi = Math.round(x), yi = Math.round(y);
        if (xi < 0 || yi < 0 || xi >= img.width || yi >= img.height) return null;
        const k = (yi * img.width + xi) * 4;
        const d = img.data;
        return 0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2];
    }

    function media(valores) {
        const ok = valores.filter(v => v != null);
        return ok.length ? ok.reduce((s, v) => s + v, 0) / ok.length : null;
    }

    function mediana(valores) {
        const ok = valores.filter(v => v != null).sort((a, b) => a - b);
        return ok.length ? ok[Math.floor(ok.length / 2)] : null;
    }

    /**
     * Lê as bolinhas de uma etiqueta já localizada.
     * Devolve { valor: '7' | 'EB' | null, escuro: [12 números 0..1], motivo }
     */
    function lerBolinhas(img, cantos, nModulos) {
        const H = homografia(cantos);
        const amostra = (u, v) => { const p = H(u, v); return cinzaEm(img, p.x, p.y); };

        // Branco: vão entre as fileiras e entre as bolinhas.
        const brancos = [];
        const vMeio = (LAYOUT.linhasV[0] + LAYOUT.linhasV[1]) / 2;
        for (let i = 0; i < 24; i++) brancos.push(amostra(LAYOUT.textoU + 0.02 + i * (LAYOUT.largura - LAYOUT.textoU - 0.04) / 23, vMeio));
        for (let i = 0; i < LAYOUT.porLinha - 1; i++) {
            for (const v of LAYOUT.linhasV) brancos.push(amostra(LAYOUT.textoU + LAYOUT.raio + (i + 0.5) * PASSO_U, v));
        }
        // Preto: miolo dos 3 quadrados de canto do QR.
        const n = nModulos || 25, c = 3.5 / n;
        const pretos = [amostra(c, c), amostra(1 - c, c), amostra(c, 1 - c)];
        const branco = mediana(brancos), preto = media(pretos);
        if (branco == null || preto == null || branco - preto < 40) {
            return { valor: null, escuro: [], motivo: 'etiqueta fora da foto ou sem contraste' };
        }

        // O centro calculado pelos cantos do QR erra um pouco longe dele (foto torta, papel
        // curvo). Cada bolinha é reencontrada pelo próprio contorno: procura, em volta do
        // ponto esperado, onde o círculo de raio R fica mais escuro.
        const nivel = v => (v == null ? 0 : (branco - v) / (branco - preto));
        const ajustar = (c0) => {
            let melhor = { u: c0.u, v: c0.v, s: -1 };
            const R = LAYOUT.raio, passo = 0.0125;
            for (let du = -0.05; du <= 0.0501; du += passo) {
                for (let dv = -0.05; dv <= 0.0501; dv += passo) {
                    let s = 0;
                    for (let k = 0; k < 20; k++) {
                        const a = k * Math.PI / 10;
                        s += nivel(amostra(c0.u + du + R * Math.cos(a), c0.v + dv + R * Math.sin(a)));
                    }
                    if (s > melhor.s) melhor = { u: c0.u + du, v: c0.v + dv, s };
                }
            }
            return melhor;
        };

        // Miolo de cada bolinha (raio 0,62), num xadrez de pontos.
        const escuro = LAYOUT.valores.map((_, i) => {
            const ctr = ajustar(centroBolinha(i)), r = LAYOUT.raio * 0.62, pts = [];
            for (let a = -3; a <= 3; a++) {
                for (let b = -3; b <= 3; b++) {
                    if (a * a + b * b > 9) continue;
                    pts.push(amostra(ctr.u + (a / 3) * r, ctr.v + (b / 3) * r));
                }
            }
            const m = media(pts);
            return m == null ? 0 : Math.max(0, Math.min(1, (branco - m) / (branco - preto)));
        });

        const ordem = escuro.map((e, i) => ({ e, i })).sort((x, y) => y.e - x.e);
        const [a, b] = ordem;
        if (a.e < 0.32) return { valor: null, escuro, motivo: 'nenhuma bolinha pintada' };
        if (a.e - b.e < 0.17) return { valor: null, escuro, motivo: 'mais de uma bolinha pintada' };
        return { valor: LAYOUT.valores[a.i], escuro, motivo: '' };
    }

    // Pinta de branco um quadrilátero (para o jsQR achar o próximo QR da foto).
    function apagarQuadrilatero(img, pontos) {
        const xs = pontos.map(p => p.x), ys = pontos.map(p => p.y);
        const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(img.width - 1, Math.ceil(Math.max(...xs)));
        const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(img.height - 1, Math.ceil(Math.max(...ys)));
        const dentro = (x, y) => {
            let sinal = 0;
            for (let i = 0; i < pontos.length; i++) {
                const p = pontos[i], q = pontos[(i + 1) % pontos.length];
                const cr = (q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x);
                if (cr !== 0) {
                    const s = cr > 0 ? 1 : -1;
                    if (sinal && s !== sinal) return false;
                    sinal = s;
                }
            }
            return true;
        };
        for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
                if (!dentro(x, y)) continue;
                const k = (y * img.width + x) * 4;
                img.data[k] = img.data[k + 1] = img.data[k + 2] = 255;
            }
        }
    }

    /**
     * Acha todas as etiquetas de uma foto.
     * img: { data: Uint8ClampedArray RGBA, width, height }  (é ALTERADA: os QRs lidos são apagados)
     * jsQR: a função da biblioteca jsQR
     * Devolve [{ codigo, dados, valor, escuro, motivo, cantos, caixa }]
     */
    function recortar(img, x, y, w, h) {
        const out = new Uint8ClampedArray(w * h * 4);
        for (let j = 0; j < h; j++) {
            const ini = ((y + j) * img.width + x) * 4;
            out.set(img.data.subarray(ini, ini + w * 4), j * w * 4);
        }
        return out;
    }

    function lerEtiquetasDaImagem(img, jsQR, opcoes) {
        const max = (opcoes && opcoes.maximo) || 60;
        const original = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
        const achadas = [];
        const vistos = new Set();
        let tentativas = 0;

        // Tenta ler um QR numa janela da foto. O jsQR acha UM código por vez e se perde
        // quando a janela tem vários; por isso a foto é varrida em janelas de vários
        // tamanhos, e cada QR lido é apagado da foto de trabalho.
        // Janela sem quase nada escuro (papel em branco, QR já lido e apagado) não tem QR.
        function temTinta(x, y, w, h) {
            let escuros = 0, total = 0;
            const passo = Math.max(2, Math.round(Math.min(w, h) / 60));
            for (let j = y; j < y + h; j += passo) {
                for (let i = x; i < x + w; i += passo) {
                    const k = (j * img.width + i) * 4;
                    if (img.data[k] + img.data[k + 1] + img.data[k + 2] < 330) escuros++;
                    total++;
                }
            }
            return escuros / total > 0.04;
        }

        function tentar(x, y, w, h) {
            if (w < img.width && !temTinta(x, y, w, h)) return false;
            tentativas++;
            const dadosJanela = (x === 0 && y === 0 && w === img.width && h === img.height) ? img.data : recortar(img, x, y, w, h);
            const r = jsQR(dadosJanela, w, h, { inversionAttempts: 'dontInvert' });
            if (!r || !r.location) return false;
            const L = r.location, mv = p => ({ x: p.x + x, y: p.y + y });
            const cantos = [mv(L.topLeftCorner), mv(L.topRightCorner), mv(L.bottomRightCorner), mv(L.bottomLeftCorner)];
            const H = homografia(cantos);
            const folga = 0.08;
            apagarQuadrilatero(img, [H(-folga, -folga), H(1 + folga, -folga), H(1 + folga, 1 + folga), H(-folga, 1 + folga)]);
            const dados = lerCodigo(r.data);
            if (!dados || vistos.has(dados.codigo)) return true; // QR alheio ou repetido: apagado, segue
            vistos.add(dados.codigo);
            const nMod = r.version ? r.version * 4 + 17 : 25;
            const bol = lerBolinhas(original, cantos, nMod);
            const caixaPts = [H(-0.06, -0.08), H(LAYOUT.largura + 0.04, -0.08), H(LAYOUT.largura + 0.04, 1.08), H(-0.06, 1.08)];
            const xs = caixaPts.map(p => p.x), ys = caixaPts.map(p => p.y);
            achadas.push({
                codigo: dados.codigo, dados, valor: bol.valor, escuro: bol.escuro, motivo: bol.motivo, cantos,
                caixa: { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
            });
            return true;
        }

        const lado = Math.max(img.width, img.height);
        const fracoes = [1, 0.5, 0.34, 0.25, 0.18, 0.13, 0.1];
        for (const f of fracoes) {
            const tam = Math.round(lado * f);
            if (tam < 120) break;
            const passo = Math.max(50, Math.round(tam / (f < 0.2 ? 3 : 2)));
            for (let y = 0; y < img.height; y += passo) {
                for (let x = 0; x < img.width; x += passo) {
                    const w = Math.min(tam, img.width - x), h = Math.min(tam, img.height - y);
                    if (w < 80 || h < 80) continue;
                    for (let k = 0; k < 4 && achadas.length < max; k++) if (!tentar(x, y, w, h)) break;
                    if (achadas.length >= max) return achadas;
                }
            }
        }
        achadas.tentativas = tentativas;
        return achadas;
    }


    // ---- Marcadores de canto da folha (balizadores) ----
    // Folha A4 com 4 quadrados pretos de 6 mm a 5 mm da borda (centros a 8 mm). O de cima à
    // esquerda é vazado (diz onde é o topo); no VERSO o de cima à direita também é vazado.
    const FOLHA = { larg: 210, alt: 297, centro: 8 };

    function acharMarcadores(img) {
        const f = Math.max(1, Math.ceil(Math.max(img.width, img.height) / 1000));
        const gw = Math.floor(img.width / f), gh = Math.floor(img.height / f);
        const g = new Uint8Array(gw * gh);
        const hist = new Array(256).fill(0);
        for (let y = 0; y < gh; y++) {
            for (let x = 0; x < gw; x++) {
                const k = ((y * f) * img.width + x * f) * 4, d = img.data;
                const v = (0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2]) | 0;
                g[y * gw + x] = v; hist[v]++;
            }
        }
        // Otsu
        const total = gw * gh;
        let soma = 0; for (let i = 0; i < 256; i++) soma += i * hist[i];
        let sB = 0, wB = 0, melhor = 0, limiar = 100;
        for (let t = 0; t < 256; t++) {
            wB += hist[t]; if (!wB) continue;
            const wF = total - wB; if (!wF) break;
            sB += t * hist[t];
            const mB = sB / wB, mF = (soma - sB) / wF, entre = wB * wF * (mB - mF) * (mB - mF);
            if (entre > melhor) { melhor = entre; limiar = t; }
        }
        // Os marcadores são pretos; as pautas são cinza. Corta bem abaixo do Otsu para a
        // pauta não grudar no marcador.
        limiar = Math.round(limiar * 0.62);
        const escuro = new Uint8Array(total);
        for (let i = 0; i < total; i++) escuro[i] = g[i] <= limiar ? 1 : 0;

        // Componentes conectados
        const rot = new Int32Array(total).fill(-1);
        const comps = [];
        const pilha = new Int32Array(total);
        for (let i = 0; i < total; i++) {
            if (!escuro[i] || rot[i] >= 0) continue;
            let topo = 0; pilha[topo++] = i; rot[i] = comps.length;
            let area = 0, x0 = gw, x1 = 0, y0 = gh, y1 = 0;
            while (topo) {
                const p = pilha[--topo], px = p % gw, py = (p - px) / gw;
                area++;
                if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
                if (px > 0 && escuro[p - 1] && rot[p - 1] < 0) { rot[p - 1] = comps.length; pilha[topo++] = p - 1; }
                if (px < gw - 1 && escuro[p + 1] && rot[p + 1] < 0) { rot[p + 1] = comps.length; pilha[topo++] = p + 1; }
                if (py > 0 && escuro[p - gw] && rot[p - gw] < 0) { rot[p - gw] = comps.length; pilha[topo++] = p - gw; }
                if (py < gh - 1 && escuro[p + gw] && rot[p + gw] < 0) { rot[p + gw] = comps.length; pilha[topo++] = p + gw; }
            }
            comps.push({ area, x0, x1, y0, y1 });
        }
        const cand = [];
        comps.forEach(c => {
            const w = c.x1 - c.x0 + 1, h = c.y1 - c.y0 + 1;
            if (w < 5 || h < 5 || w / h > 1.6 || h / w > 1.6) return;
            if (c.x0 === 0 || c.y0 === 0 || c.x1 === gw - 1 || c.y1 === gh - 1) return;
            const fill = c.area / (w * h);
            if (fill < 0.6) return;
            const cx = (c.x0 + c.x1) / 2, cy = (c.y0 + c.y1) / 2;
            const vazado = !escuro[Math.round(cy) * gw + Math.round(cx)];
            if (!vazado && fill < 0.82) return;
            cand.push({ x: cx * f + f / 2, y: cy * f + f / 2, lado: (w + h) / 2 * f, vazado });
        });
        cand.sort((a, b) => b.lado - a.lado);
        const top = cand.slice(0, 24);
        const areaQuad = q => {
            let a = 0;
            for (let i = 0; i < 4; i++) { const p = q[i], r = q[(i + 1) % 4]; a += p.x * r.y - r.x * p.y; }
            return Math.abs(a) / 2;
        };
        const ordenar = q => {
            const cx = q.reduce((s, p) => s + p.x, 0) / 4, cy = q.reduce((s, p) => s + p.y, 0) / 4;
            return q.slice().sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
        };
        let achado = null, melhorArea = img.width * img.height * 0.2;
        const n = top.length;
        for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) for (let d = c + 1; d < n; d++) {
            const q = [top[a], top[b], top[c], top[d]];
            const ls = q.map(p => p.lado), mx = Math.max(...ls), mn = Math.min(...ls);
            if (mx / mn > 1.7) continue;
            const o = ordenar(q), ar = areaQuad(o);
            if (ar <= melhorArea) continue;
            // lados opostos parecidos (é um retângulo visto de lado, não 4 pontos soltos)
            const dist = (p, r) => Math.hypot(p.x - r.x, p.y - r.y);
            const l = [dist(o[0], o[1]), dist(o[1], o[2]), dist(o[2], o[3]), dist(o[3], o[0])];
            if (Math.min(l[0], l[2]) / Math.max(l[0], l[2]) < 0.6 || Math.min(l[1], l[3]) / Math.max(l[1], l[3]) < 0.6) continue;
            melhorArea = ar; achado = o;
        }
        if (!achado) return null;
        // Gira a lista (sentido horário) até o vazado ficar em 1º (topo-esquerda).
        const vaz = achado.map(p => p.vazado);
        const nVaz = vaz.filter(Boolean).length;
        let ini = -1;
        if (nVaz === 1) ini = vaz.indexOf(true);
        else if (nVaz === 2) { for (let i = 0; i < 4; i++) if (vaz[i] && vaz[(i + 1) % 4]) ini = i; }
        if (ini < 0) { // sem vazado legível: o canto mais acima/esquerda é o topo
            let m = Infinity;
            achado.forEach((p, i) => { if (p.x + p.y < m) { m = p.x + p.y; ini = i; } });
        }
        const cantos = [0, 1, 2, 3].map(i => achado[(ini + i) % 4]).map(p => ({ x: p.x, y: p.y }));
        return { cantos, verso: nVaz === 2, certeza: nVaz === 1 || nVaz === 2 };
    }

    // Endireita e recorta a folha pelos marcadores. Devolve { width, height, data } RGBA.
    function endireitarFolha(img, cantos, largura) {
        const W = largura || 1240, H = Math.round(W * FOLHA.alt / FOLHA.larg);
        const Hm = homografia(cantos);
        const cu = FOLHA.larg - 2 * FOLHA.centro, cv = FOLHA.alt - 2 * FOLHA.centro;
        const out = new Uint8ClampedArray(W * H * 4);
        const d = img.data, iw = img.width, ih = img.height;
        for (let y = 0; y < H; y++) {
            const v = ((y + 0.5) / H * FOLHA.alt - FOLHA.centro) / cv;
            for (let x = 0; x < W; x++) {
                const u = ((x + 0.5) / W * FOLHA.larg - FOLHA.centro) / cu;
                const p = Hm(u, v);
                const k = (y * W + x) * 4;
                const x0 = Math.floor(p.x), y0 = Math.floor(p.y);
                if (x0 < 0 || y0 < 0 || x0 >= iw - 1 || y0 >= ih - 1) { out[k] = out[k + 1] = out[k + 2] = 255; out[k + 3] = 255; continue; }
                const fx = p.x - x0, fy = p.y - y0;
                const a = (y0 * iw + x0) * 4, b = a + 4, c = a + iw * 4, e = c + 4;
                for (let ch = 0; ch < 3; ch++) {
                    out[k + ch] = (d[a + ch] * (1 - fx) + d[b + ch] * fx) * (1 - fy) + (d[c + ch] * (1 - fx) + d[e + ch] * fx) * fy;
                }
                out[k + 3] = 255;
            }
        }
        return { width: W, height: H, data: out };
    }

    // Valor lido -> nota gravada. EB (em branco) vira nota 0 e marca a entrega como em branco.
    function notaDoValor(valor) {
        if (valor === 'EB') return { nota: '0', emBranco: true };
        if (valor == null || valor === '') return null;
        return { nota: String(valor), emBranco: false };
    }

    const API = { FORMATOS, gerarPdfCartoes, FOLHA, acharMarcadores, endireitarFolha, textoSeguro, LAYOUT, TIPOS, PIMACO_A4356, centroBolinha, montarCodigo, lerCodigo, gerarPdfEtiquetas, homografia, lerBolinhas, lerEtiquetasDaImagem, notaDoValor };
    if (typeof module !== 'undefined' && module.exports) module.exports = API;
    raiz.ENTREGAS_OPS = API;
})(typeof self !== 'undefined' ? self : (typeof window !== 'undefined' ? window : globalThis));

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

    /**
     * Gera o PDF das etiquetas.
     * itens: [{ codigo, nome, linha2 }]
     * libs: { PDFLib, qrcode }  (pdf-lib e qrcode-generator)
     * opcoes: { inicio: posição da 1ª etiqueta livre na folha (1..33) }
     */
    async function gerarPdfEtiquetas(itens, libs, opcoes) {
        const { PDFDocument, StandardFonts, rgb } = libs.PDFLib;
        const F = PIMACO_A4356;
        const porFolha = F.colunas * F.linhas;
        const inicio = Math.max(1, Math.min(porFolha, parseInt((opcoes && opcoes.inicio) || 1, 10) || 1)) - 1;
        const doc = await PDFDocument.create();
        doc.setTitle('Etiquetas de entrega');
        const fonte = await doc.embedFont(StandardFonts.Helvetica);
        const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
        const preto = rgb(0, 0, 0), cinza = rgb(0.55, 0.55, 0.55);
        let pagina = null;

        itens.forEach((item, n) => {
            const pos = inicio + n;
            const k = pos % porFolha;
            if (!pagina || k === 0) pagina = doc.addPage([F.pagina[0] * MM, F.pagina[1] * MM]);
            const col = k % F.colunas, lin = Math.floor(k / F.colunas);
            const x0 = (F.margemEsq + col * (F.larg + F.vaoH) + F.recuo) * MM;
            const topoEtq = F.pagina[1] - F.margemSup - lin * (F.alt + F.vaoV);
            const q = F.qr * MM;
            const yTopo = (topoEtq - (F.alt - F.qr) / 2) * MM;   // topo do QR (PDF: y para cima)

            // QR
            const qr = libs.qrcode(0, 'M');
            qr.addData(item.codigo);
            qr.make();
            const nMod = qr.getModuleCount();
            const m = q / nMod;
            for (let r = 0; r < nMod; r++) {
                for (let c = 0; c < nMod; c++) {
                    if (!qr.isDark(r, c)) continue;
                    // junta módulos vizinhos da mesma linha num retângulo só
                    let c2 = c;
                    while (c2 + 1 < nMod && qr.isDark(r, c2 + 1)) c2++;
                    pagina.drawRectangle({ x: x0 + c * m, y: yTopo - (r + 1) * m, width: (c2 - c + 1) * m + 0.05, height: m + 0.05, color: preto });
                    c = c2;
                }
            }

            // Texto
            const xt = x0 + LAYOUT.textoU * q;
            const largTexto = (LAYOUT.largura - LAYOUT.textoU) * q;
            const t1 = 0.135 * q, t2 = 0.105 * q;
            pagina.drawText(caber(textoSeguro(item.nome), negrito, t1, largTexto), { x: xt, y: yTopo - t1 * 0.85, size: t1, font: negrito, color: preto });
            pagina.drawText(caber(textoSeguro(item.linha2), fonte, t2, largTexto), { x: xt, y: yTopo - t1 * 0.85 - t2 * 1.3, size: t2, font: fonte, color: preto });

            // Bolinhas
            LAYOUT.valores.forEach((v, i) => {
                const c = centroBolinha(i);
                const cx = x0 + c.u * q, cy = yTopo - c.v * q, r = LAYOUT.raio * q;
                pagina.drawCircle({ x: cx, y: cy, size: r, borderColor: preto, borderWidth: 0.6 });
                const tam = r * (v.length > 1 ? 0.8 : 1.0);
                const w = fonte.widthOfTextAtSize(v, tam);
                pagina.drawText(v, { x: cx - w / 2, y: cy - tam * 0.35, size: tam, font: fonte, color: cinza });
            });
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

    // Valor lido -> nota gravada. EB (em branco) vira nota 0 e marca a entrega como em branco.
    function notaDoValor(valor) {
        if (valor === 'EB') return { nota: '0', emBranco: true };
        if (valor == null || valor === '') return null;
        return { nota: String(valor), emBranco: false };
    }

    const API = { LAYOUT, TIPOS, PIMACO_A4356, centroBolinha, montarCodigo, lerCodigo, gerarPdfEtiquetas, homografia, lerBolinhas, lerEtiquetasDaImagem, notaDoValor };
    if (typeof module !== 'undefined' && module.exports) module.exports = API;
    raiz.ENTREGAS_OPS = API;
})(typeof self !== 'undefined' ? self : (typeof window !== 'undefined' ? window : globalThis));

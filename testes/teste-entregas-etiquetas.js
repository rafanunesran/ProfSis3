// ETIQUETAS DE ENTREGA (entregas_operacoes.js)
//
// Gera a folha Pimaco com 12 etiquetas, rasteriza (pdftoppm), "pinta" uma bolinha em cada
// uma (uma fica em branco, outra com duas pintadas), entorta a foto (rotação + escala) e
// confere: as 12 etiquetas são achadas na mesma foto, a nota certa é lida, a sem marca e
// a com duas vão para revisão (valor null).
//
// Precisa das bibliotecas locais (sem internet): em /tmp/libs, `npm i jsqr@1.4.0
// qrcode-generator@1.4.4 @cantoo/pdf-lib@2.11.1` (ou LIBS=/outra/pasta/node_modules).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const LIBS = process.env.LIBS || '/tmp/libs/node_modules';
const OPS = require('../entregas_operacoes.js');
const jsQR = require(path.join(LIBS, 'jsqr'));
const qrcode = require(path.join(LIBS, 'qrcode-generator'));
const PDFLib = require(path.join(LIBS, '@cantoo/pdf-lib'));

let falhas = 0;
const ok = (cond, msg) => { console.log((cond ? '✓ ' : '✗ ') + msg); if (!cond) falhas++; };

(async () => {
    ok(OPS.lerCodigo(OPS.montarCodigo('C', 'abc', '12')).tipo === 'compensacao', 'código ida e volta');
    ok(OPS.lerCodigo('https://site.com') === null, 'QR alheio é ignorado');

    const itens = [];
    for (let i = 0; i < 12; i++) itens.push({ codigo: OPS.montarCodigo('P', 'lq2x3ab-9f8e7d6c5b4a', 'est-' + i + '-k9y8z7w6'), nome: 'Estudante ' + (i + 1) + ' Souza', linha2: '8D · Pesquisa 4º bim' });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'etq-'));
    fs.writeFileSync(path.join(dir, 'e.pdf'), await OPS.gerarPdfEtiquetas(itens, { PDFLib, qrcode }, { inicio: 4 }));
    const DPI = 200;
    execFileSync('pdftoppm', ['-r', String(DPI), '-gray', path.join(dir, 'e.pdf'), path.join(dir, 'p')]);
    const pgm = fs.readFileSync(fs.readdirSync(dir).filter(f => f.endsWith('.pgm')).map(f => path.join(dir, f))[0]);
    const cab = pgm.toString('latin1', 0, 40).split(/\s+/);
    const W = +cab[1], H = +cab[2];
    const off = pgm.length - W * H;
    const g = new Uint8Array(pgm.subarray(off));
    const px = DPI / 25.4, F = OPS.PIMACO_A4356, L = OPS.LAYOUT;
    const esperado = {};
    itens.forEach((it, n) => {
        const k = n + 3, col = k % 3, lin = Math.floor(k / 3);
        const x0 = (F.margemEsq + col * (F.larg + F.vaoH) + F.recuo) * px;
        const top = (F.margemSup + lin * F.alt + (F.alt - F.qr) / 2) * px, q = F.qr * px;
        const pinta = i => {
            const c = OPS.centroBolinha(i), cx = x0 + c.u * q, cy = top + c.v * q, r = L.raio * q * 0.85;
            for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) g[y * W + x] = 40;
        };
        const i = (n * 5 + 2) % 12;
        if (n === 6) esperado[it.codigo] = null;
        else if (n === 8) { pinta(i); pinta((i + 1) % 12); esperado[it.codigo] = null; }
        else { pinta(i); esperado[it.codigo] = L.valores[i]; }
    });
    // "Foto": gira 9° e reduz para 80%, fundo escuro.
    const ang = 9 * Math.PI / 180, s = 0.8;
    const W2 = Math.round(W * s * 1.1), H2 = Math.round(H * s * 1.1);
    const rgba = new Uint8ClampedArray(W2 * H2 * 4);
    const cs = Math.cos(ang), sn = Math.sin(ang);
    for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
        const dx = (x - W2 / 2) / s, dy = (y - H2 / 2) / s;
        const sx = Math.round(cs * dx + sn * dy + W / 2), sy = Math.round(-sn * dx + cs * dy + H / 2);
        const v = (sx >= 0 && sy >= 0 && sx < W && sy < H) ? g[sy * W + sx] : 70;
        const k = (y * W2 + x) * 4; rgba[k] = rgba[k + 1] = rgba[k + 2] = v; rgba[k + 3] = 255;
    }
    const lidas = OPS.lerEtiquetasDaImagem({ width: W2, height: H2, data: rgba }, jsQR);
    ok(lidas.length === 12, `12 etiquetas achadas numa foto só (achou ${lidas.length})`);
    let certas = 0;
    lidas.forEach(l => { if (esperado[l.codigo] === l.valor) certas++; else console.log('   ', l.codigo, 'lido', l.valor, 'esperado', esperado[l.codigo], l.motivo); });
    ok(certas === lidas.length, `notas lidas certas: ${certas}/${lidas.length}`);
    ok(OPS.notaDoValor('EB').emBranco && OPS.notaDoValor('EB').nota === '0', 'EB vira nota 0 em branco');
    fs.rmSync(dir, { recursive: true, force: true });
    if (falhas) { console.log(falhas + ' falha(s)'); process.exit(1); }
    console.log('tudo certo');
})();

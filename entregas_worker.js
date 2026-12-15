// entregas_worker.js — lê as fotos de entregas fora da tela (Web Worker).
//
// Recebe { id, blobs } com as fotos de UMA folha (frente, verso...), acha os QRs das
// etiquetas (entregas_operacoes.js), lê a bolinha pintada e devolve:
//   achadas:  [{ codigo, valor, motivo, escuro, recorte }]  (recorte "em pé" para a revisão)
//   arquivos: [Blob JPEG reduzido de cada foto]               (evidência arquivada no aparelho)
// As fotos não saem do aparelho.

importScripts('https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js', 'entregas_operacoes.js?v=1.3');

const LADO_MAX = 2400;      // leitura: QR de 21 mm numa folha A4 ainda fica com ~170 px
const LADO_ARQUIVO = 1600;  // arquivo: letra à mão legível, ~200-300 KB por página

async function recorteEmPe(fonte, cantos) {
    const L = self.ENTREGAS_OPS.LAYOUT;
    const S = 150;                                  // lado do QR no recorte
    const ox = 0.08 * S, oy = 0.1 * S;
    const w = Math.round((L.largura + 0.16) * S), h = Math.round(1.2 * S);
    const tela = new OffscreenCanvas(w, h);
    const ctx = tela.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    const [p0, p1, , p3] = cantos;
    const ex = { x: p1.x - p0.x, y: p1.y - p0.y }, ey = { x: p3.x - p0.x, y: p3.y - p0.y };
    const det = ex.x * ey.y - ey.x * ex.y;
    if (Math.abs(det) < 1e-6) return null;
    const a = S * ey.y / det, c = -S * ey.x / det, b = -S * ex.y / det, d = S * ex.x / det;
    ctx.setTransform(a, b, c, d, ox - (a * p0.x + c * p0.y), oy - (b * p0.x + d * p0.y));
    ctx.drawImage(fonte, 0, 0);
    return tela.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
}

async function reduzir(bmp, lado, qualidade) {
    const s = Math.min(1, lado / Math.max(bmp.width, bmp.height));
    const tela = new OffscreenCanvas(Math.round(bmp.width * s), Math.round(bmp.height * s));
    tela.getContext('2d').drawImage(bmp, 0, 0, tela.width, tela.height);
    return tela.convertToBlob({ type: 'image/jpeg', quality: qualidade });
}

async function lerUma(blob) {
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const s = Math.min(1, LADO_MAX / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
    const tela = new OffscreenCanvas(w, h);
    const ctx = tela.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    // Folha com os 4 marcadores de canto: arquiva endireitada e recortada (A4 em pé).
    // Sem marcadores (folha antiga, caderno): arquiva a foto reduzida, como veio.
    let arquivo, verso = false, endireitada = false;
    const ops = self.ENTREGAS_OPS;
    const m = ops.acharMarcadores({ width: w, height: h, data: img.data });
    if (m) {
        const f = ops.endireitarFolha({ width: w, height: h, data: img.data }, m.cantos, 1240);
        const t = new OffscreenCanvas(f.width, f.height);
        t.getContext('2d').putImageData(new ImageData(f.data, f.width, f.height), 0, 0);
        arquivo = await t.convertToBlob({ type: 'image/jpeg', quality: 0.75 });
        verso = m.verso; endireitada = true;
    } else {
        arquivo = await reduzir(bmp, LADO_ARQUIVO, 0.72);
    }
    bmp.close && bmp.close();
    const achadas = self.ENTREGAS_OPS.lerEtiquetasDaImagem({ width: w, height: h, data: img.data }, self.jsQR);
    const saida = [];
    for (const a of achadas) {
        let recorte = null;
        try { recorte = await recorteEmPe(tela, a.cantos); } catch (e) { /* revisão fica sem imagem */ }
        saida.push({ codigo: a.codigo, valor: a.valor, motivo: a.motivo, escuro: a.escuro, recorte });
    }
    return { achadas: saida, arquivo, verso, endireitada };
}

self.onmessage = async (ev) => {
    const { id } = ev.data || {};
    const blobs = (ev.data && (ev.data.blobs || (ev.data.blob ? [ev.data.blob] : []))) || [];
    try {
        const porCodigo = new Map();
        const paginas = [];
        for (const b of blobs) {
            const r = await lerUma(b);
            paginas.push({ blob: r.arquivo, verso: r.verso, temEtiqueta: r.achadas.length > 0, endireitada: r.endireitada });
            for (const a of r.achadas) {
                const ja = porCodigo.get(a.codigo);
                // Mesma etiqueta em duas fotos da folha: vale a leitura que achou a nota.
                if (!ja || (!ja.valor && a.valor)) porCodigo.set(a.codigo, a);
            }
        }
        // Frente (com etiqueta, ou sem o marcador de verso) antes do verso.
        paginas.sort((a, b) => (a.verso - b.verso) || (b.temEtiqueta - a.temEtiqueta));
        self.postMessage({ id, ok: true, achadas: [...porCodigo.values()], arquivos: paginas.map(p => p.blob), paginas: paginas.map(p => ({ verso: p.verso, endireitada: p.endireitada })) });
    } catch (erro) {
        self.postMessage({ id, ok: false, erro: String((erro && erro.message) || erro) });
    }
};

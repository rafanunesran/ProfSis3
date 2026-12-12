// entregas_worker.js — lê as fotos de entregas fora da tela (Web Worker).
//
// Recebe { id, blob } da foto, acha os QRs das etiquetas (entregas_operacoes.js), lê a
// bolinha pintada e devolve, para cada etiqueta, o código, o valor e um recorte "em pé"
// da etiqueta (para a revisão). A foto não sai do aparelho.

importScripts('https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js', 'entregas_operacoes.js?v=1.0');

const LADO_MAX = 2400;   // fotos maiores são reduzidas: QR de 21 mm numa folha A4 ainda fica com ~170 px

async function recorteEmPe(fonte, cantos, larguraQr) {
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

async function miniatura(fonte) {
    const s = Math.min(1, 640 / Math.max(fonte.width, fonte.height));
    const tela = new OffscreenCanvas(Math.round(fonte.width * s), Math.round(fonte.height * s));
    tela.getContext('2d').drawImage(fonte, 0, 0, tela.width, tela.height);
    return tela.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
}

self.onmessage = async (ev) => {
    const { id, blob } = ev.data || {};
    try {
        const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
        const s = Math.min(1, LADO_MAX / Math.max(bmp.width, bmp.height));
        const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
        const tela = new OffscreenCanvas(w, h);
        const ctx = tela.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(bmp, 0, 0, w, h);
        bmp.close && bmp.close();
        const img = ctx.getImageData(0, 0, w, h);
        const achadas = self.ENTREGAS_OPS.lerEtiquetasDaImagem({ width: w, height: h, data: img.data }, self.jsQR);
        const saida = [];
        for (const a of achadas) {
            let recorte = null;
            try { recorte = await recorteEmPe(tela, a.cantos); } catch (e) { /* revisão fica sem imagem */ }
            saida.push({ codigo: a.codigo, valor: a.valor, motivo: a.motivo, escuro: a.escuro, recorte });
        }
        const foto = saida.length ? null : await miniatura(tela);
        self.postMessage({ id, ok: true, achadas: saida, miniatura: foto });
    } catch (erro) {
        self.postMessage({ id, ok: false, erro: String((erro && erro.message) || erro) });
    }
};

// baixar_no_app.js — faz os "Baixar" do site funcionarem dentro do app Android.
//
// A WebView do app ignora <a download href="blob:..."> (não tem gerenciador de downloads
// para arquivos criados no próprio site). Aqui, só dentro do app novo (que tem a ponte
// EdiProfApp.salvarArquivo), qualquer download de blob:/data: é lido no JS e entregue ao
// app, que salva em Downloads/EdiProf e abre o arquivo. Fora do app nada muda.
(function () {
    'use strict';
    if (typeof window === 'undefined') return;
    const temPonte = () => !!(window.EdiProfApp && typeof window.EdiProfApp.salvarArquivo === 'function');

    // Código que faz URL.revokeObjectURL logo depois do click() mataria o blob antes da
    // leitura (que é assíncrona). No app, a revogação espera 1 minuto.
    const revogarOriginal = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = function (url) {
        if (temPonte()) { setTimeout(() => revogarOriginal(url), 60000); return; }
        return revogarOriginal(url);
    };

    function paraBase64(blob) {
        return new Promise((ok, falha) => {
            const r = new FileReader();
            r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ''));
            r.onerror = () => falha(r.error);
            r.readAsDataURL(blob);
        });
    }

    async function entregar(href, nome) {
        try {
            const blob = await (await fetch(href)).blob();
            const b64 = await paraBase64(blob);
            window.EdiProfApp.salvarArquivo(b64, nome || 'arquivo', blob.type || 'application/octet-stream');
        } catch (e) {
            alert('Não consegui salvar o arquivo no aparelho: ' + (e && e.message || e));
        }
    }

    function tratar(a) {
        if (!temPonte() || !a || !a.hasAttribute || !a.hasAttribute('download')) return false;
        const href = a.href || '';
        if (!/^(blob|data):/i.test(href)) return false;
        entregar(href, a.getAttribute('download') || '');
        return true;
    }

    // link.click() feito pelo código
    const clickOriginal = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
        if (tratar(this)) return;
        return clickOriginal.apply(this, arguments);
    };
    // toque do professor num link de download
    document.addEventListener('click', (ev) => {
        const a = ev.target && ev.target.closest ? ev.target.closest('a[download]') : null;
        if (a && tratar(a)) { ev.preventDefault(); ev.stopPropagation(); }
    }, true);

    window.baixarNoApp = { entregar, temPonte };
})();

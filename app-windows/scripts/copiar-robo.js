// Copia os scripts do robô do APK (mesmos arquivos que o site publica em /robo/) para dentro do
// app Windows, como reserva quando não dá para baixar do site.
const fs = require('fs');
const path = require('path');
const origem = path.join(__dirname, '..', '..', 'app-android', 'android', 'app', 'src', 'main', 'assets', 'robo');
const destino = path.join(__dirname, '..', 'robo');
fs.mkdirSync(destino, { recursive: true });
for (const nome of ['sala-futuro-acoes.js', 'etiquetas-notas.js']) fs.copyFileSync(path.join(origem, nome), path.join(destino, nome));
console.log('Scripts do robô copiados para', destino);

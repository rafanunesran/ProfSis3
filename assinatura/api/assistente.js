// ASSISTENTES AUTORIZADOS (Claude, ChatGPT, Gemini...) lendo o status do robo: /api/assistente
// Um so' ponto de entrada para todas as rotas (o vercel.json manda ?rota=...); a logica
// mora em ../assistente.mjs.
import { tratarAssistente } from '../assistente.mjs';

export const config = { runtime: 'edge' };

export default function handler(request) {
    return tratarAssistente(request, process.env);
}

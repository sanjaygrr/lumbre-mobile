import AsyncStorage from '@react-native-async-storage/async-storage';
import api from './api';

/** El servidor avisa que algo cambió; cada pantalla vuelve a leer por la API. */
export type Mensaje =
  | { tipo: 'listo' | 'cambio' }
  | { tipo: 'posicion'; unit: number; latitude: number; longitude: number; timestamp: string };

const oyentes = new Set<(m: Mensaje) => void>();
let ws: WebSocket | null = null;
let listo = false;
let abriendo = false;
let espera = 1000;
let reintento: ReturnType<typeof setTimeout> | null = null;

export const vivoConectado = () => listo;

async function abrir() {
  if (ws || abriendo || !oyentes.size) return;
  abriendo = true;
  try {
    const guardada = __DEV__ ? await AsyncStorage.getItem('@Api:baseURL') : null;
    const token = await AsyncStorage.getItem('@Auth:token');
    if (!token || !oyentes.size) return;
    const base = (guardada || api.defaults.baseURL || '').replace(/\/api\/?$/, '').replace(/^http/, 'ws');
    const actual = new WebSocket(`${base}/ws/vivo/`);
    ws = actual;
    // El token va en el primer mensaje: en la dirección quedaría en los registros.
    actual.onopen = () => actual.send(JSON.stringify({ token }));
    actual.onmessage = evento => {
      let mensaje: Mensaje;
      try { mensaje = JSON.parse(String(evento.data)); } catch { return; }
      if (mensaje.tipo === 'listo') { listo = true; espera = 1000; }
      oyentes.forEach(oir => oir(mensaje));
    };
    actual.onclose = () => {
      if (ws !== actual) return;
      ws = null;
      listo = false;
      programar();
    };
  } catch {
    ws = null;
  } finally {
    abriendo = false;
    if (!ws) programar();
  }
}

function programar() {
  if (reintento || !oyentes.size) return;
  reintento = setTimeout(() => { reintento = null; abrir(); }, espera);
  espera = Math.min(espera * 2, 30000);
}

export function oirVivo(oir: (m: Mensaje) => void): () => void {
  oyentes.add(oir);
  abrir();
  return () => {
    oyentes.delete(oir);
    if (oyentes.size) return;
    // Nadie mira: se cierra. También pasa al salir de la cuenta.
    if (reintento) { clearTimeout(reintento); reintento = null; }
    const viejo = ws;
    ws = null;
    listo = false;
    espera = 1000;
    viejo?.close();
  };
}

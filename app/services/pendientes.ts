import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import api from './api';

/**
 * Botones que funcionan sin señal: si no hay red, la acción queda guardada con
 * su hora y sale sola, en orden, al volver la conexión. El servidor acepta
 * repetidas, así que reintentar no duplica nada.
 */
type Accion = { id: string; usuario: number; metodo: 'post' | 'patch'; url: string; datos: any; hora: number };

const CLAVE = '@Lumbre:pendientes';
const VIGENCIA = 12 * 3600 * 1000;
const avisar = new Set<(cuantas: number, rechazo?: string) => void>();
let turno: Promise<unknown> = Promise.resolve();
let timer: ReturnType<typeof setInterval> | null = null;

// Todo lo que toca la cola pasa de a uno, para no perder ni desordenar acciones.
function enTurno<T>(tarea: () => Promise<T>): Promise<T> {
  const mia = turno.then(tarea, tarea);
  turno = mia.catch(() => {});
  return mia;
}

async function yo(): Promise<number | null> {
  try { return JSON.parse((await AsyncStorage.getItem('@Auth:user')) || 'null')?.id ?? null; } catch { return null; }
}

async function leer(): Promise<Accion[]> {
  try {
    const cola: Accion[] = JSON.parse((await AsyncStorage.getItem(CLAVE)) || '[]');
    return cola.filter(a => Date.now() - a.hora < VIGENCIA);
  } catch { return []; }
}

async function guardar(cola: Accion[], usuario: number | null, rechazo?: string) {
  await AsyncStorage.setItem(CLAVE, JSON.stringify(cola));
  const mias = cola.filter(a => a.usuario === usuario).length;
  avisar.forEach(f => f(mias, rechazo));
  if (cola.length && !timer) timer = setInterval(() => { vaciar(); }, 5000);
  if (!cola.length && timer) { clearInterval(timer); timer = null; }
}

const valeReintentar = (error: any) => {
  const codigo = error?.response?.status;
  return !codigo || codigo >= 500 || codigo === 401 || codigo === 429;
};

async function mandarCola(): Promise<Accion[]> {
  const usuario = await yo();
  let cola = await leer();
  for (const accion of cola.filter(a => a.usuario === usuario)) {
    let rechazo: string | undefined;
    try {
      await api.request({ method: accion.metodo, url: accion.url, data: accion.datos });
    } catch (error: any) {
      if (valeReintentar(error)) break;
      rechazo = error.response?.data?.error || 'Una acción guardada ya no se pudo aplicar.';
    }
    cola = cola.filter(a => a.id !== accion.id);
    await guardar(cola, usuario, rechazo);
  }
  return cola.filter(a => a.usuario === usuario);
}

/** Intenta mandar lo guardado. */
export const vaciar = () => enTurno(async () => {
  const cola = await leer();
  if (cola.length) await mandarCola();
}).catch(() => {});

/** Manda ahora, o la deja guardada si no hay señal. Lanza si el servidor la rechaza. */
export function enviarOGuardar(metodo: Accion['metodo'], url: string, datos: any): Promise<'enviada' | 'guardada'> {
  const hora = Date.now();
  return enTurno(async () => {
    const antes = await mandarCola();
    if (!antes.length) {
      try {
        await api.request({ method: metodo, url, data: datos });
        return 'enviada';
      } catch (error) {
        if (!valeReintentar(error)) throw error;
      }
    }
    const usuario = await yo();
    if (!usuario) throw new Error('sin sesión');
    await guardar([...await leer(), { id: Crypto.randomUUID(), usuario, metodo, url, datos, hora }], usuario);
    return 'guardada';
  });
}

export function oirPendientes(f: (cuantas: number, rechazo?: string) => void): () => void {
  avisar.add(f);
  enTurno(async () => guardar(await leer(), await yo())).catch(() => {});
  return () => { avisar.delete(f); };
}

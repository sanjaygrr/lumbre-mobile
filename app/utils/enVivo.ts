import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { oirVivo, vivoConectado } from '../services/vivo';

const CON_SOCKET_MS = 20000;

/**
 * Lee al abrir, al volver a la app y apenas el servidor avisa un cambio.
 * Sin aviso en vivo consulta cada `cadaMs`; con aviso, sólo de respaldo.
 */
export function useEnVivo(leer: () => Promise<unknown> | void, cadaMs = 5000) {
  const ref = useRef(leer);
  ref.current = leer;

  useEffect(() => {
    let ocupado = false;
    let otraVez = false;
    let ultima = 0;
    let espera: ReturnType<typeof setTimeout> | null = null;
    let vivo = true;
    const correr = async () => {
      if (!vivo || AppState.currentState === 'background') return;
      if (ocupado) { otraVez = true; return; }
      ocupado = true;
      ultima = Date.now();
      try {
        await ref.current();
      } catch {
        // Cada pantalla muestra su propio error; el siguiente intento sigue.
      } finally {
        ocupado = false;
        if (otraVez) { otraVez = false; correr(); }
      }
    };
    correr();
    const timer = setInterval(() => {
      if (ocupado || (vivoConectado() && Date.now() - ultima < CON_SOCKET_MS)) return;
      correr();
    }, cadaMs);
    const callar = oirVivo(mensaje => {
      if (mensaje.tipo === 'posicion' || espera) return;
      // Varios avisos seguidos son una sola lectura.
      espera = setTimeout(() => { espera = null; correr(); }, 120);
    });
    const estado = AppState.addEventListener('change', s => { if (s === 'active') correr(); });
    return () => {
      vivo = false;
      clearInterval(timer);
      if (espera) clearTimeout(espera);
      callar();
      estado.remove();
    };
  }, [cadaMs]);
}

export function mensajeDeError(error: any, respaldo: string): string {
  const datos = error?.response?.data;
  const texto = datos?.error ?? datos?.detail ?? (datos && typeof datos === 'object' ? Object.values(datos)[0] : null);
  const primero = Array.isArray(texto) ? texto[0] : texto;
  return typeof primero === 'string' ? primero : respaldo;
}

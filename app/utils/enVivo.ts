import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

/** Vuelve a leer mientras la pantalla está abierta, y al volver a la app. */
export function useEnVivo(leer: () => Promise<unknown> | void, cadaMs = 5000) {
  const ref = useRef(leer);
  ref.current = leer;

  useEffect(() => {
    let ocupado = false;
    const correr = async () => {
      if (ocupado || AppState.currentState === 'background') return;
      ocupado = true;
      try {
        await ref.current();
      } catch {
        // Cada pantalla muestra su propio error; el siguiente intento sigue.
      } finally {
        ocupado = false;
      }
    };
    correr();
    const timer = setInterval(correr, cadaMs);
    const estado = AppState.addEventListener('change', s => { if (s === 'active') correr(); });
    return () => { clearInterval(timer); estado.remove(); };
  }, [cadaMs]);
}

export function mensajeDeError(error: any, respaldo: string): string {
  const datos = error?.response?.data;
  const texto = datos?.error ?? datos?.detail ?? (datos && typeof datos === 'object' ? Object.values(datos)[0] : null);
  const primero = Array.isArray(texto) ? texto[0] : texto;
  return typeof primero === 'string' ? primero : respaldo;
}

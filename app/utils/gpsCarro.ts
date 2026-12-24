import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import api from '../services/api';

const CLAVE = '@Lumbre:tabletDelCarro';
const CADA_MS = 8000;

/**
 * Este equipo va fijo en el carro: manda la posición del carro y no se apaga.
 * Se marca a mano, para que el teléfono de alguien que viene de su casa no
 * mueva el carro en el mapa. Funciona mientras la pantalla está abierta.
 */
export function useGpsCarro(unidad: number | undefined) {
  const [esTablet, setEsTablet] = useState(false);
  const [problema, setProblema] = useState('');

  useEffect(() => {
    if (!unidad) return;
    AsyncStorage.getItem(CLAVE).then(v => setEsTablet(v === String(unidad))).catch(() => {});
  }, [unidad]);

  useEffect(() => {
    if (!esTablet || !unidad) return;
    let vivo = true;
    let mandando = false;
    let ultima = 0;
    let sub: Location.LocationSubscription | null = null;
    activateKeepAwakeAsync('carro').catch(() => {});
    (async () => {
      const permiso = await Location.requestForegroundPermissionsAsync();
      if (!vivo) return;
      if (permiso.status !== 'granted') {
        setProblema('Falta el permiso de ubicación: el carro no se ve en el mapa.');
        return;
      }
      sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: CADA_MS, distanceInterval: 0 },
        async ({ coords }) => {
          if (!vivo || mandando || Date.now() - ultima < CADA_MS) return;
          mandando = true;
          try {
            await api.post(`/units/${unidad}/posicion/`, { latitude: coords.latitude, longitude: coords.longitude });
            ultima = Date.now();
            if (vivo) setProblema('');
          } catch (error: any) {
            if (vivo && error?.response?.status === 403) setProblema('Sube al carro o confirma que vas para compartir su posición.');
          } finally {
            mandando = false;
          }
        },
      );
      if (!vivo) sub.remove();
    })().catch(() => { if (vivo) setProblema('No se pudo obtener la ubicación.'); });
    return () => {
      vivo = false;
      sub?.remove();
      Promise.resolve(deactivateKeepAwake('carro')).catch(() => {});
    };
  }, [esTablet, unidad]);

  const alternar = async () => {
    const nuevo = !esTablet;
    setEsTablet(nuevo);
    setProblema('');
    if (nuevo) await AsyncStorage.setItem(CLAVE, String(unidad));
    else await AsyncStorage.removeItem(CLAVE);
  };

  return { esTablet, alternar, problema };
}

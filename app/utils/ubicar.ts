import { Platform } from 'react-native';
import * as Location from 'expo-location';
import { googleMapsKey, loadGoogleMaps } from '../components/MapWidget/googleMapa';

export type Punto = { latitude: number; longitude: number };

/**
 * Busca una dirección. Devuelve null si no la encuentra o si el servicio falla.
 * En la web expo-location no sabe buscar direcciones: se usa Google.
 */
export async function ubicar(consulta: string): Promise<Punto | null> {
  try {
    if (Platform.OS !== 'web') {
      const [punto] = await Location.geocodeAsync(consulta);
      return punto ? { latitude: punto.latitude, longitude: punto.longitude } : null;
    }
    const busqueda = (async () => {
      await loadGoogleMaps(googleMapsKey());
      const geocoder = new (window as any).google.maps.Geocoder();
      const { results } = await geocoder.geocode({ address: consulta, region: 'cl' });
      const donde = results?.[0]?.geometry?.location;
      return donde ? { latitude: donde.lat(), longitude: donde.lng() } : null;
    })();
    const limite = new Promise<null>(listo => setTimeout(() => listo(null), 6000));
    return await Promise.race([busqueda, limite]);
  } catch {
    return null;
  }
}

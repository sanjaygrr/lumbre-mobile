import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { StackScreenProps } from '@react-navigation/stack';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAuth } from '../context/AuthContext';
import api, { asList } from '../services/api';
import type { RootStackParamList } from '../navigation/types';
import { borderRadius, colors, spacing, touch, typography, unitStatus } from '../theme/colors';
import { enviarOGuardar, oirPendientes, vaciar } from '../services/pendientes';
import { mensajeDeError, useEnVivo } from '../utils/enVivo';
import { useGpsCarro } from '../utils/gpsCarro';

type Puesto = 'LEADER' | 'DRIVER' | 'CREW';
type Miembro = {
  id: number; usuario: number; nombre: string; rol: Puesto; estado: string; conduce: boolean;
};

const PUESTO: Record<Puesto, string> = { DRIVER: 'Conductor', LEADER: 'OBAC', CREW: 'Tripulante' };
const ACCION: Record<string, string> = {
  EN_ROUTE: 'EN CAMINO', ON_SCENE: 'EN EL LUGAR', RETURNING: 'REGRESAMOS',
  RECONDITIONING: 'REACONDICIONANDO', RELEASED: 'CARRO LISTO',
};
// El paso normal de cada estado. Lo demás (anular, devolverse) va más chico.
const NORMAL: Record<string, string> = {
  DISPATCHED: 'EN_ROUTE', EN_ROUTE: 'ON_SCENE', ON_SCENE: 'RETURNING',
  RETURNING: 'RECONDITIONING', RECONDITIONING: 'RELEASED',
};
// Las mismas transiciones del servidor, para seguir avanzando sin señal.
const SIGUIENTES: Record<string, string[]> = {
  DISPATCHED: ['EN_ROUTE', 'RELEASED'], EN_ROUTE: ['ON_SCENE', 'RETURNING'], ON_SCENE: ['RETURNING'],
  RETURNING: ['RECONDITIONING'], RECONDITIONING: ['RELEASED'], RELEASED: [],
};
const A_BORDO = ['ABOARD', 'ON_SCENE'];

/** Pantalla de la tablet del carro: emergencia, asientos y el siguiente estado. */
export default function ModoCarroScreen({ route, navigation }: StackScreenProps<RootStackParamList, 'ModoCarro'>) {
  const { assignmentId } = route.params;
  const { user, role } = useAuth();
  const ancho = useWindowDimensions().width >= 900;
  const [salida, setSalida] = useState<any>(null);
  const [emergencia, setEmergencia] = useState<any>(null);
  const [gente, setGente] = useState<Miembro[]>([]);
  const [eligiendo, setEligiendo] = useState<{ puesto: Puesto; actual?: Miembro } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  const [sinSenal, setSinSenal] = useState(false);
  const [porAnular, setPorAnular] = useState(false);
  const [porEnviar, setPorEnviar] = useState(0);
  const gps = useGpsCarro(salida?.unit);

  useEffect(() => oirPendientes((cuantas, rechazo) => {
    setPorEnviar(cuantas);
    if (rechazo) setError(rechazo);
  }), []);

  const leer = useCallback(async () => {
    try {
      await vaciar();
      const [a, t] = await Promise.all([
        api.get(`/assignments/${assignmentId}/`),
        api.get(`/assignments/${assignmentId}/tripulacion/`),
      ]);
      setSalida(a.data);
      setGente(asList(t.data));
      setSinSenal(false);
      const i = await api.get(`/incidents/${a.data.incident}/`).catch(() => null);
      if (i) setEmergencia(i.data);
    } catch (e: any) {
      setSinSenal(true);
      if (e?.response) setError(mensajeDeError(e, 'No se pudo abrir este despacho.'));
    }
  }, [assignmentId]);
  useEnVivo(leer, 4000);

  const aBordo = gente.filter(m => A_BORDO.includes(m.estado));
  const conductor = aBordo.find(m => m.rol === 'DRIVER');
  const obac = aBordo.find(m => m.rol === 'LEADER');
  const atras = aBordo.filter(m => m.rol === 'CREW');
  const vienen = gente.filter(m => m.estado === 'ACCEPTED');
  const cupos: number = salida?.unit_details?.crew_seats ?? 4;
  const asientosAtras = Math.max(cupos, atras.length);

  // Primero quien dijo que viene; para conducir, primero los habilitados.
  const candidatos = useMemo(() => {
    if (!eligiendo) return [];
    const orden = (m: Miembro) =>
      (eligiendo.puesto === 'DRIVER' && !m.conduce ? 10 : 0)
      + (A_BORDO.includes(m.estado) ? 1 : m.estado === 'ACCEPTED' ? 0 : m.estado === 'NOTIFIED' ? 2 : 3);
    return gente.filter(m => m.usuario !== eligiendo.actual?.usuario).sort((a, b) => orden(a) - orden(b));
  }, [eligiendo, gente]);

  const actuar = async (metodo: 'post' | 'patch', url: string, datos: any, mostrar: () => void) => {
    if (ocupado) return;
    setOcupado(true);
    setError('');
    try {
      if (await enviarOGuardar(metodo, url, datos) === 'enviada') await leer();
      else { mostrar(); setSinSenal(true); }
    } catch (e) {
      setError(mensajeDeError(e, 'No se guardó. Revisa la señal y toca de nuevo.'));
    } finally {
      setOcupado(false);
    }
  };

  const sentar = (usuario: number, puesto: Puesto | null) => {
    setEligiendo(null);
    actuar('post', `/assignments/${assignmentId}/asiento/`, { usuario, puesto }, () => setGente(lista => lista.map(m => {
      if (m.usuario === usuario) return { ...m, rol: puesto || 'CREW', estado: puesto ? 'ABOARD' : 'ACCEPTED' };
      return puesto && puesto !== 'CREW' && m.rol === puesto ? { ...m, rol: 'CREW' } : m;
    })));
  };
  const avanzar = (status: string) => actuar(
    'patch', `/assignments/${assignmentId}/`, { status, ocurrio: new Date().toISOString() },
    () => setSalida((s: any) => ({ ...s, status, siguientes: SIGUIENTES[status] || [] })),
  );

  if (!salida) {
    return (
      <SafeAreaView style={[styles.pantalla, styles.centro]}>
        {error ? <Text style={styles.error}>{error}</Text> : <ActivityIndicator size="large" color={colors.accent} />}
        <Pressable style={styles.secundario} onPress={() => navigation.goBack()}><Text style={styles.secundarioTexto}>Volver</Text></Pressable>
      </SafeAreaView>
    );
  }

  const siguientes: string[] = salida.siguientes || [];
  const normal = siguientes.includes(NORMAL[salida.status]) ? NORMAL[salida.status] : null;
  const otros = siguientes.filter(s => s !== normal);
  // Mismo permiso que aplica el servidor: mandos, o quien va de OBAC.
  const puedeAvanzar = role !== 'FIREFIGHTER' || gente.some(m => m.usuario === user?.id && m.rol === 'LEADER');
  const visual = unitStatus[salida.status as keyof typeof unitStatus] || unitStatus.DISPATCHED;
  const direccion = [emergencia?.address, emergencia?.comuna].filter(Boolean).join(', ');

  const asiento = (puesto: Puesto, m: Miembro | undefined, key: string) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      accessibilityLabel={`${PUESTO[puesto]}: ${m ? m.nombre : 'vacío'}`}
      onPress={() => setEligiendo({ puesto, actual: m })}
      style={({ pressed }) => [styles.asiento, m && styles.asientoLleno, pressed && { opacity: 0.6 }]}
    >
      <Text style={styles.puesto}>{PUESTO[puesto]}</Text>
      <Text style={[styles.nombre, !m && { color: colors.textMuted }]} numberOfLines={2}>{m ? m.nombre : 'Toca para subir'}</Text>
      {puesto === 'DRIVER' && m && !m.conduce && <Text style={styles.aviso}>Sin habilitación registrada</Text>}
    </Pressable>
  );

  return (
    <SafeAreaView style={styles.pantalla}>
      <View style={styles.cabecera}>
        <Pressable accessibilityRole="button" accessibilityLabel="Volver" onPress={() => navigation.goBack()} style={styles.volver}>
          <Ionicons name="arrow-back" size={28} color={colors.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[styles.llamado, !ancho && styles.llamadoAngosto]}>
            {[emergencia?.dispatch_code, direccion || salida.incident_title].filter(Boolean).join('  ')}
          </Text>
          {!!emergencia?.description && <Text style={styles.referencia} numberOfLines={2}>{emergencia.description}</Text>}
          {emergencia?.location_approximate && <Text style={styles.aviso}>Punto del mapa aproximado: guíate por la dirección</Text>}
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={styles.carro}>{salida.unit_name}</Text>
          <Text style={[styles.estado, { color: visual.text, backgroundColor: visual.bg }]}>{visual.label}</Text>
        </View>
      </View>
      {(sinSenal || porEnviar > 0) && (
        <Text style={styles.sinSenal}>
          {porEnviar > 0
            ? `Sin señal: ${porEnviar === 1 ? '1 acción guardada, sale sola' : `${porEnviar} acciones guardadas, salen solas`} al volver`
            : 'Sin conexión: lo que ves puede estar atrasado'}
        </Text>
      )}

      <View style={[styles.cuerpo, ancho && { flexDirection: 'row' }]}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.asientos}>
          <View style={styles.fila}>
            {asiento('DRIVER', conductor, 'DRIVER')}
            {asiento('LEADER', obac, 'LEADER')}
          </View>
          <View style={styles.fila}>
            {Array.from({ length: asientosAtras }, (_, i) => asiento('CREW', atras[i], `CREW-${i}`))}
          </View>
          <Text style={styles.vienen}>
            {vienen.length ? `Vienen: ${vienen.map(m => m.nombre).join(', ')}` : 'Nadie más en camino al carro'}
          </Text>
          <Pressable accessibilityRole="switch" aria-checked={gps.esTablet} onPress={gps.alternar} style={styles.tablet}>
            <Ionicons name={gps.esTablet ? 'checkbox' : 'square-outline'} size={28} color={gps.esTablet ? colors.success : colors.textMuted} />
            <Text style={[styles.vienen, { flex: 1 }]}>Este equipo va fijo en el carro: comparte su posición</Text>
          </Pressable>
          {!!gps.problema && <Text style={styles.aviso}>{gps.problema}</Text>}
        </ScrollView>
        <View style={[styles.acciones, ancho && { width: 340 }]}>
          {!!error && <Text style={styles.error}>{error}</Text>}
          {puedeAvanzar && otros.map(s => {
            const anula = s === 'RELEASED';
            return (
              <Pressable
                key={s}
                accessibilityRole="button"
                disabled={ocupado}
                onPress={() => {
                  if (anula && !porAnular) {
                    setPorAnular(true);
                    setTimeout(() => setPorAnular(false), 4000);
                    return;
                  }
                  setPorAnular(false);
                  avanzar(s);
                }}
                style={[styles.secundario, anula && porAnular && { borderColor: colors.danger }]}
              >
                <Text style={[styles.secundarioTexto, anula && porAnular && { color: colors.danger }]}>
                  {!anula ? 'Nos devolvemos' : porAnular ? 'Toca de nuevo para anular' : 'Anular salida'}
                </Text>
              </Pressable>
            );
          })}
          {normal && !puedeAvanzar ? (
            <Text style={styles.vienen}>El estado del carro lo marca el OBAC.</Text>
          ) : normal ? (
            <Pressable
              accessibilityRole="button"
              disabled={ocupado}
              onPress={() => avanzar(normal)}
              style={({ pressed }) => [styles.gigante, ancho && { flex: 1 }, (pressed || ocupado) && { backgroundColor: colors.primaryPressed }]}
            >
              <Text style={styles.giganteTexto}>{ACCION[normal]}</Text>
            </Pressable>
          ) : <Text style={styles.vienen}>Este despacho ya terminó.</Text>}
        </View>
      </View>

      <Modal visible={!!eligiendo} transparent animationType="fade" onRequestClose={() => setEligiendo(null)}>
        <Pressable style={styles.fondo} onPress={() => setEligiendo(null)}>
          <Pressable style={styles.hoja}>
            <Text style={styles.hojaTitulo}>{eligiendo ? PUESTO[eligiendo.puesto] : ''}</Text>
            <ScrollView contentContainerStyle={styles.baldosas}>
              {eligiendo?.actual && (
                <Pressable style={[styles.baldosa, { borderColor: colors.danger }]} onPress={() => sentar(eligiendo.actual!.usuario, null)}>
                  <Text style={styles.nombre}>Bajar a {eligiendo.actual.nombre}</Text>
                </Pressable>
              )}
              {candidatos.map(m => (
                <Pressable key={m.id} style={styles.baldosa} onPress={() => sentar(m.usuario, eligiendo!.puesto)}>
                  <Text style={styles.nombre}>{m.nombre}</Text>
                  <Text style={styles.puesto}>
                    {A_BORDO.includes(m.estado) ? `A bordo, ${PUESTO[m.rol]}` : m.estado === 'ACCEPTED' ? 'Viene' : m.estado === 'DECLINED' ? 'Dijo que no puede' : 'Sin responder'}
                    {eligiendo?.puesto === 'DRIVER' ? (m.conduce ? ' · Habilitado' : ' · Sin habilitación') : ''}
                  </Text>
                </Pressable>
              ))}
              {candidatos.length === 0 && <Text style={styles.vienen}>No hay nadie más avisado en este despacho.</Text>}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  pantalla: { flex: 1, backgroundColor: colors.background },
  centro: { alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.lg },
  cabecera: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, backgroundColor: colors.surface },
  volver: { width: touch, height: touch, alignItems: 'center', justifyContent: 'center' },
  llamado: { ...typography.h2, color: colors.text },
  llamadoAngosto: { fontSize: 20, lineHeight: 26 },
  referencia: { ...typography.bodySmall, color: colors.textMuted },
  carro: { ...typography.h1, color: colors.text },
  estado: { ...typography.label, paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: borderRadius.sm, overflow: 'hidden' },
  sinSenal: { ...typography.label, color: colors.warning, backgroundColor: colors.warningFill, padding: spacing.sm, textAlign: 'center' },
  cuerpo: { flex: 1, padding: spacing.md, gap: spacing.md },
  asientos: { gap: spacing.md },
  fila: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  asiento: { flexGrow: 1, flexBasis: 150, minHeight: 104, justifyContent: 'center', padding: spacing.md, borderRadius: borderRadius.md, borderWidth: 2, borderStyle: 'dashed', borderColor: colors.border },
  asientoLleno: { borderStyle: 'solid', borderColor: colors.success, backgroundColor: '#0A2A1E' },
  puesto: { ...typography.bodySmall, color: colors.textMuted },
  nombre: { ...typography.h3, color: colors.text },
  aviso: { ...typography.caption, color: colors.warning, fontWeight: '700' },
  vienen: { ...typography.body, color: colors.textMuted },
  tablet: { minHeight: touch, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  acciones: { gap: spacing.md },
  gigante: { minHeight: 120, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.lg, backgroundColor: colors.primary, padding: spacing.md },
  giganteTexto: { fontSize: 34, lineHeight: 42, fontWeight: '800', color: colors.white, textAlign: 'center' },
  secundario: { minHeight: touch, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.md, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.lg },
  secundarioTexto: { ...typography.button, color: colors.text },
  error: { ...typography.label, color: colors.danger },
  fondo: { flex: 1, backgroundColor: colors.scrim, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  hoja: { width: '100%', maxWidth: 720, maxHeight: '85%', padding: spacing.lg, gap: spacing.md, borderRadius: borderRadius.lg, backgroundColor: colors.surfaceRaised },
  hojaTitulo: { ...typography.h2, color: colors.text },
  baldosas: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  baldosa: { flexGrow: 1, flexBasis: 220, minHeight: 88, justifyContent: 'center', padding: spacing.md, borderRadius: borderRadius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
});

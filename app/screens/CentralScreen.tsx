import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import * as Crypto from 'expo-crypto';

import MapScreen from './MapScreen';
import { useAuth } from '../context/AuthContext';
import api, { asList } from '../services/api';
import { borderRadius, colors, spacing, typography, unitStatus } from '../theme/colors';
import { compararCarros, etiquetaCarro } from '../utils/claves';
import { mensajeDeError, useEnVivo } from '../utils/enVivo';
import { ubicar, type Punto } from '../utils/ubicar';

const TIPOS = [
  ['ESTRUCTURAL', 'Estructural'], ['FORESTAL', 'Forestal'], ['RESCATE', 'Rescate'],
  ['HAZMAT', 'Hazmat'], ['OTRO', 'Otro'],
] as const;
const LUGAR: Record<string, string> = { FORESTAL: 'FORESTAL' };
const ESTADO_GENTE: Record<string, string> = {
  NOTIFIED: 'sin responder', ACCEPTED: 'viene', ABOARD: 'a bordo', ON_SCENE: 'en el lugar',
  RETURNED: 'de vuelta', DECLINED: 'no puede',
};
const PUESTO: Record<string, string> = { LEADER: 'OBAC', DRIVER: 'Conductor', CREW: 'Tripulante' };

type Dotacion = { unit: number; en_cuartel: number; disponibles: number; conductores: number; conductores_registrados: number };

function hace(iso?: string) {
  const min = Math.max(0, Math.floor((Date.now() - Date.parse(iso || '')) / 60000));
  return Number.isFinite(min) ? (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`) : '';
}

/** Computador de la central: ingreso, mapa y carros a la vista, sin pasos. */
export default function CentralScreen() {
  const { user, role } = useAuth();
  const navigation = useNavigation<any>();
  const claveRef = useRef<TextInput>(null);

  const [clave, setClave] = useState('');
  const [tipo, setTipo] = useState<string>('ESTRUCTURAL');
  const [direccion, setDireccion] = useState('');
  const [comuna, setComuna] = useState('');
  const [comunaBase, setComunaBase] = useState('');
  const [referencia, setReferencia] = useState('');
  const [punto, setPunto] = useState<Punto | null>(null);
  const [puntoManual, setPuntoManual] = useState(false);
  const [buscando, setBuscando] = useState(false);
  const [elegidos, setElegidos] = useState<number[]>([]);
  const [activa, setActiva] = useState<number | null>(null);

  const [carros, setCarros] = useState<any[]>([]);
  const [dotacion, setDotacion] = useState<Record<number, Dotacion>>({});
  const [companias, setCompanias] = useState<any[]>([]);
  const [emergencias, setEmergencias] = useState<any[]>([]);
  const [salidas, setSalidas] = useState<{ asignacion: any; gente: any[] }[]>([]);
  const [sinSenal, setSinSenal] = useState(false);
  const [enviando, setEnviando] = useState(false);
  // El mismo formulario reenviado lleva el mismo id: el servidor no lo duplica.
  const envio = useRef({ firma: '', id: '' });
  const [aviso, setAviso] = useState<{ texto: string; malo: boolean } | null>(null);

  useEffect(() => {
    api.get('/departments/').then(({ data }) => {
      const propio = asList(data).find(d => d.id === user?.fire_department);
      if (propio?.comuna) {
        setComunaBase(propio.comuna);
        setComuna(actual => actual || propio.comuna);
      }
    }).catch(() => {});
    api.get('/companies/').then(({ data }) => setCompanias(asList(data))).catch(() => {});
  }, [user?.fire_department]);

  const activaRef = useRef(activa);
  activaRef.current = activa;
  const leer = useCallback(async () => {
    try {
      const [u, d, i] = await Promise.all([
        api.get('/units/'), api.get('/units/dotacion/'), api.get('/incidents/', { params: { active: true } }),
      ]);
      setCarros(asList(u.data).sort(compararCarros));
      setDotacion(Object.fromEntries(asList(d.data).map(x => [x.unit, x])));
      setEmergencias(asList(i.data).sort((a, b) => Date.parse(b.reported_at) - Date.parse(a.reported_at)));
      const cual = activaRef.current;
      if (cual) {
        const { data } = await api.get('/assignments/ciclo/', { params: { incident: cual } });
        const filas = Object.values(data.fases || {}).flat() as any[];
        const conGente = await Promise.all(filas.map(async asignacion => ({
          asignacion,
          gente: await api.get(`/assignments/${asignacion.id}/tripulacion/`)
            .then(r => asList(r.data)).catch(() => []),
        })));
        if (activaRef.current === cual) setSalidas(conGente);
      }
      setSinSenal(false);
    } catch {
      setSinSenal(true);
    }
  }, []);
  useEnVivo(leer, 4000);
  useEffect(() => { setSalidas([]); setElegidos([]); leer(); }, [activa, leer]);

  // Busca el punto al dejar de escribir. Si la central lo marcó a mano, manda ese.
  useEffect(() => {
    if (puntoManual || direccion.trim().length < 4 || !comuna.trim()) {
      if (!puntoManual) setPunto(null);
      setBuscando(false);
      return;
    }
    let vivo = true;
    setPunto(null);
    setBuscando(true);
    const timer = setTimeout(async () => {
      const hallado = await ubicar(`${direccion.trim()}, ${comuna.trim()}, Chile`);
      if (!vivo) return;
      setPunto(hallado);
      setBuscando(false);
    }, 600);
    return () => { vivo = false; clearTimeout(timer); };
  }, [direccion, comuna, puntoManual]);

  const libres = useMemo(() => carros.filter(c => c.status === 'AVAILABLE' || c.status === 'STANDBY'), [carros]);
  const noLibres = useMemo(() => carros.filter(c => !libres.includes(c)), [carros, libres]);
  const alternar = (id: number) =>
    setElegidos(l => (l.includes(id) ? l.filter(x => x !== id) : [...l, id]));

  const limpiar = () => {
    setClave(''); setDireccion(''); setReferencia(''); setComuna(comunaBase); setTipo('ESTRUCTURAL');
    setPunto(null); setPuntoManual(false); setElegidos([]); setActiva(null); setAviso(null);
    claveRef.current?.focus();
  };

  const despachar = async () => {
    if (enviando) return;
    const elegidosLibres = elegidos.filter(id => libres.some(c => c.id === id));
    if (!elegidosLibres.length) return setAviso({ texto: 'Elige al menos un carro.', malo: true });
    if (!activa && (!clave.trim() || !direccion.trim())) {
      return setAviso({ texto: 'Falta la clave o la dirección.', malo: true });
    }
    setEnviando(true);
    setAviso(null);
    try {
      let generales = 0;
      if (activa) {
        const fallas: string[] = [];
        for (const unit of elegidosLibres) {
          try {
            const { data } = await api.post('/assignments/', { unit, incident: activa });
            if (data.aviso_general) generales += 1;
          } catch (e) {
            fallas.push(`${carros.find(c => c.id === unit)?.name}: ${mensajeDeError(e, 'no salió')}`);
          }
        }
        if (fallas.length) {
          setAviso({ texto: fallas.join(' '), malo: true });
          await leer();
          return;
        }
        setElegidos([]);
      } else {
        // Sin punto exacto igual se despacha: sale el del cuartel, marcado como aproximado.
        const primero = carros.find(c => c.id === elegidosLibres[0]);
        const cuartel = companias.find(c => c.id === primero?.company && c.latitude && c.longitude)
          || companias.find(c => c.latitude && c.longitude);
        const donde = punto || (cuartel && { latitude: cuartel.latitude, longitude: cuartel.longitude });
        if (!donde) {
          setAviso({ texto: 'No encontré la dirección. Haz clic en el mapa para marcar el punto.', malo: true });
          return;
        }
        const cuerpo = {
          incident: {
            title: `${clave.trim()} ${direccion.trim()}`,
            dispatch_code: clave.trim(),
            description: referencia.trim(),
            requested_units: elegidosLibres.length,
            incident_type: tipo,
            geographic_type: LUGAR[tipo] || 'URBANO',
            address: direccion.trim(),
            comuna: comuna.trim(),
            latitude: donde.latitude,
            longitude: donde.longitude,
            location_approximate: !punto,
            ...(role === 'SUPER_ADMIN' ? { fire_department: primero?.fire_department } : {}),
          },
          dispatches: elegidosLibres.map(unit => ({ unit })),
        };
        const firma = JSON.stringify(cuerpo);
        if (envio.current.firma !== firma) envio.current = { firma, id: Crypto.randomUUID() };
        const { data } = await api.post('/incidents/create-and-dispatch/', {
          ...cuerpo, incident: { ...cuerpo.incident, client_id: envio.current.id },
        });
        envio.current = { firma: '', id: '' };
        generales = data.assignments.filter((a: any) => a.aviso_general).length;
        limpiar();
        setActiva(data.incident.id);
      }
      setAviso({
        texto: generales ? 'Despachado. Sin operativos en algún carro: se avisó a toda su compañía.' : 'Despachado.',
        malo: generales > 0,
      });
      await leer();
    } catch (e) {
      setAviso({ texto: mensajeDeError(e, 'No se despachó. Revisa la conexión y vuelve a intentar.'), malo: true });
    } finally {
      setEnviando(false);
    }
  };

  const teclas = useRef({ despachar, limpiar, alternar, libres });
  teclas.current = { despachar, limpiar, alternar, libres };
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const alTeclear = (e: KeyboardEvent) => {
      if (!navigation.isFocused()) return;
      const t = teclas.current;
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); t.despachar(); return; }
      if (e.key === 'Escape') { t.limpiar(); return; }
      const escribiendo = ['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName);
      if (!escribiendo && !e.ctrlKey && !e.metaKey && !e.altKey && /^[1-9]$/.test(e.key)) {
        const carro = t.libres[Number(e.key) - 1];
        if (carro) t.alternar(carro.id);
      }
    };
    // En captura: los campos de React Native Web no dejan subir la tecla.
    document.addEventListener('keydown', alTeclear, true);
    return () => document.removeEventListener('keydown', alTeclear, true);
  }, [navigation]);

  const seleccionada = emergencias.find(e => e.id === activa);

  return (
    <View style={styles.pantalla}>
      <ScrollView style={styles.lado} contentContainerStyle={styles.columna}>
        <Text style={styles.titulo}>Nueva emergencia</Text>
        <Campo label="Clave">
          <TextInput ref={claveRef} autoFocus value={clave} onChangeText={t => { setClave(t); setActiva(null); }}
            placeholder="10-0" placeholderTextColor={colors.textDisabled} style={[styles.input, styles.inputClave]} />
        </Campo>
        <Campo label="Dirección">
          <TextInput value={direccion} onChangeText={t => { setDireccion(t); setPuntoManual(false); setActiva(null); }}
            placeholder="Calle y número" placeholderTextColor={colors.textDisabled} style={styles.input} />
        </Campo>
        <Campo label="Comuna">
          <TextInput value={comuna} onChangeText={t => { setComuna(t); setPuntoManual(false); }} style={styles.input} />
        </Campo>
        <Text style={[styles.nota, { color: punto ? colors.success : colors.warning }]}>
          {punto ? (puntoManual ? 'Punto marcado en el mapa' : 'Dirección encontrada')
            : buscando ? 'Buscando la dirección…'
              : direccion.trim().length >= 4 ? 'No la encontré. Haz clic en el mapa, o despacha igual con ubicación aproximada.'
                : 'También puedes hacer clic en el mapa'}
        </Text>
        <Campo label="Tipo">
          <View style={styles.chips}>
            {TIPOS.map(([id, label]) => (
              <Pressable key={id} accessibilityRole="radio" aria-checked={tipo === id}
                onPress={() => setTipo(id)} style={[styles.chip, tipo === id && styles.chipSi]}>
                <Text style={styles.chipTexto}>{label}</Text>
              </Pressable>
            ))}
          </View>
        </Campo>
        <Campo label="Referencia (opcional)">
          <TextInput value={referencia} onChangeText={setReferencia} multiline
            placeholder="Riesgos, personas, cómo llegar" placeholderTextColor={colors.textDisabled}
            style={[styles.input, { minHeight: 72, paddingTop: spacing.sm }]} />
        </Campo>
        <Pressable onPress={limpiar} style={styles.limpiar}><Text style={styles.nota}>Limpiar (Esc)</Text></Pressable>
      </ScrollView>

      <View style={styles.centro}>
        {sinSenal && <Text style={styles.sinSenal}>Sin conexión con el servidor: los datos pueden estar atrasados</Text>}
        <View style={{ flex: 1 }}>
          <MapScreen alMarcar={p => { setPunto(p); setPuntoManual(true); setActiva(null); }} marcado={activa ? null : punto} />
        </View>
        <ScrollView style={styles.activas}>
          <Text style={styles.titulo}>Emergencias activas ({emergencias.length})</Text>
          {emergencias.map(e => (
            <Pressable key={e.id} onPress={() => setActiva(e.id === activa ? null : e.id)}
              style={[styles.activa, e.id === activa && styles.activaSi]}>
              <Text style={styles.activaClave}>{e.dispatch_code || '—'}</Text>
              <Text style={styles.activaTexto} numberOfLines={1}>{e.address || e.title}</Text>
              <Text style={styles.nota}>{(e.recursos || []).map((r: any) => r.carro).join(', ') || 'sin carros'}</Text>
              <Text style={styles.nota}>{hace(e.reported_at)}</Text>
            </Pressable>
          ))}
          {emergencias.length === 0 && <Text style={styles.nota}>No hay emergencias activas.</Text>}
        </ScrollView>
      </View>

      <View style={styles.lado}>
        <ScrollView contentContainerStyle={styles.columna}>
          {seleccionada && (
            <>
              <View style={styles.filaTitulo}>
                <Text style={[styles.titulo, { flex: 1 }]} numberOfLines={2}>{seleccionada.title}</Text>
                <Pressable onPress={() => navigation.navigate('EmergenciaViva', { incidentId: seleccionada.id })}>
                  <Text style={styles.enlace}>Ver detalle</Text>
                </Pressable>
              </View>
              {salidas.map(({ asignacion, gente }) => (
                <View key={asignacion.id} style={styles.salida}>
                  <View style={styles.filaTitulo}>
                    <Text style={[styles.carroNombre, { flex: 1 }]}>{asignacion.carro}</Text>
                    <Text style={[styles.estado, { color: unitStatus[asignacion.status as keyof typeof unitStatus]?.text }]}>{asignacion.status_display}</Text>
                  </View>
                  {gente.map((m: any) => (
                    <Text key={m.id} style={[styles.persona, ['ACCEPTED', 'ABOARD', 'ON_SCENE'].includes(m.estado) && { color: colors.text }]}>
                      {m.nombre} · {ESTADO_GENTE[m.estado] || m.estado_texto}
                      {['ABOARD', 'ON_SCENE'].includes(m.estado) ? ` (${PUESTO[m.rol]})` : ''}
                      {m.estado === 'NOTIFIED' && !m.avisado ? ' · sin aviso en el teléfono' : ''}
                    </Text>
                  ))}
                  {gente.length === 0 && <Text style={styles.nota}>Sin gente registrada</Text>}
                </View>
              ))}
            </>
          )}
          <Text style={styles.titulo}>{seleccionada ? 'Sumar carros' : 'Carros libres'}</Text>
          {libres.map((c, i) => {
            const d = dotacion[c.id];
            const total = d ? d.en_cuartel + d.disponibles : 0;
            const si = elegidos.includes(c.id);
            return (
              <Pressable key={c.id} accessibilityRole="checkbox" aria-checked={si}
                onPress={() => alternar(c.id)} style={[styles.carro, si && styles.carroSi]}>
                <Text style={styles.tecla}>{i < 9 ? i + 1 : ''}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.carroNombre}>{c.name}</Text>
                  <Text style={styles.nota} numberOfLines={1}>{[etiquetaCarro(c.unit_type, c.type_display), c.company_name].filter(Boolean).join(' · ')}</Text>
                  {d && total === 0
                    ? <Text style={[styles.nota, styles.alerta]}>0 operativos: avisará a toda la compañía</Text>
                    : d && <Text style={[styles.nota, { color: colors.success }]}>{d.en_cuartel} en cuartel, {d.disponibles} disponibles</Text>}
                  {!!d && total > 0 && d.conductores === 0 && (
                    <Text style={[styles.nota, { color: colors.warning }]}>
                      {d.conductores_registrados ? 'Sin conductor operativo' : 'Sin conductores registrados'}
                    </Text>
                  )}
                </View>
              </Pressable>
            );
          })}
          {libres.length === 0 && <Text style={styles.nota}>No hay carros libres.</Text>}
          {noLibres.length > 0 && <Text style={styles.titulo}>Ocupados</Text>}
          {noLibres.map(c => (
            <Text key={c.id} style={styles.nota}>{c.name} · {c.company_name} · {c.status_display}</Text>
          ))}
        </ScrollView>
        <View style={styles.pie}>
          {aviso && <Text style={[styles.aviso, { color: aviso.malo ? colors.danger : colors.success }]}>{aviso.texto}</Text>}
          <Pressable accessibilityRole="button" disabled={enviando} onPress={despachar}
            style={({ pressed }) => [styles.despachar, (pressed || enviando) && { backgroundColor: colors.primaryPressed }]}>
            <Text style={styles.despacharTexto}>
              {enviando ? 'Despachando…' : `${activa ? 'SUMAR' : 'DESPACHAR'}${elegidos.length ? ` ${elegidos.length} ${elegidos.length === 1 ? 'CARRO' : 'CARROS'}` : ''}`}
            </Text>
            <Text style={styles.atajo}>Ctrl + Enter</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function Campo({ label, children }: { label: string; children: React.ReactNode }) {
  return <View style={{ gap: spacing.xs }}><Text style={styles.label}>{label}</Text>{children}</View>;
}

const styles = StyleSheet.create({
  pantalla: { flex: 1, flexDirection: 'row', backgroundColor: colors.background },
  lado: { width: '27%', minWidth: 300, maxWidth: 420, flexGrow: 0, flexShrink: 0, backgroundColor: colors.surface },
  columna: { padding: spacing.md, gap: spacing.sm },
  centro: { flex: 1, minWidth: 0 },
  titulo: { ...typography.label, fontSize: 18, color: colors.text, marginTop: spacing.xs },
  filaTitulo: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  enlace: { ...typography.bodySmall, color: colors.accent },
  label: { ...typography.caption, color: colors.textMuted },
  nota: { ...typography.caption, color: colors.textMuted },
  alerta: { color: colors.danger, fontWeight: '700' },
  input: { ...typography.bodySmall, minHeight: 46, paddingHorizontal: spacing.md, color: colors.text, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.sm },
  inputClave: { fontSize: 26, fontWeight: '700', minHeight: 58, lineHeight: 32 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  chip: { minHeight: 40, justifyContent: 'center', paddingHorizontal: spacing.sm + 4, borderRadius: borderRadius.sm, borderWidth: 1, borderColor: colors.border },
  chipSi: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipTexto: { ...typography.caption, color: colors.text, fontWeight: '700' },
  limpiar: { minHeight: 40, justifyContent: 'center' },
  sinSenal: { ...typography.label, color: colors.warning, backgroundColor: colors.warningFill, padding: spacing.sm, textAlign: 'center' },
  activas: { maxHeight: 220, flexGrow: 0, padding: spacing.md, backgroundColor: colors.background },
  activa: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 44, paddingHorizontal: spacing.sm, borderRadius: borderRadius.sm },
  activaSi: { backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.accent },
  activaClave: { ...typography.label, color: colors.accent, minWidth: 56 },
  activaTexto: { ...typography.bodySmall, color: colors.text, flex: 1 },
  salida: { padding: spacing.sm, borderRadius: borderRadius.sm, backgroundColor: colors.background, gap: 2 },
  estado: { ...typography.caption, fontWeight: '700' },
  persona: { ...typography.caption, color: colors.textMuted },
  carro: { flexDirection: 'row', gap: spacing.sm, padding: spacing.sm, borderRadius: borderRadius.sm, borderWidth: 2, borderColor: colors.border },
  carroSi: { borderColor: colors.accent, backgroundColor: '#3A1C0C' },
  carroNombre: { ...typography.label, fontSize: 18, color: colors.text },
  tecla: { ...typography.label, color: colors.textMuted, width: 18, textAlign: 'center' },
  pie: { padding: spacing.md, gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border },
  aviso: { ...typography.bodySmall, fontWeight: '700' },
  despachar: { minHeight: 68, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.md, backgroundColor: colors.primary },
  despacharTexto: { ...typography.h3, fontWeight: '800', color: colors.white },
  atajo: { ...typography.caption, color: colors.white },
});

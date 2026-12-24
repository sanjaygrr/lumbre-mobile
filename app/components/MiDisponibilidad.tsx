import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import api from '../services/api';
import { borderRadius, colors, spacing, touch, typography } from '../theme/colors';
import { mensajeDeError, useEnVivo } from '../utils/enVivo';

type Estado = 'AT_STATION' | 'AVAILABLE' | 'UNAVAILABLE';
type Respuesta = { estado: Estado; vence: string | null; vencida: boolean };

const OPCIONES: { id: Estado; label: string; icono: keyof typeof Ionicons.glyphMap }[] = [
  { id: 'AT_STATION', label: 'En cuartel', icono: 'home' },
  { id: 'AVAILABLE', label: 'Disponible', icono: 'checkmark-circle' },
  { id: 'UNAVAILABLE', label: 'No disponible', icono: 'remove-circle' },
];

const hora = (iso: string) =>
  new Date(iso).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false });

/** Un toque para decir si puedes salir. Vence sola. */
export default function MiDisponibilidad() {
  const [actual, setActual] = useState<Respuesta | null>(null);
  const [guardando, setGuardando] = useState<Estado | null>(null);
  const [error, setError] = useState('');

  const leer = useCallback(async () => {
    const { data } = await api.get<Respuesta>('/users/disponibilidad/');
    setActual(data);
  }, []);
  useEnVivo(leer, 30000);

  const marcar = async (estado: Estado) => {
    if (guardando) return;
    setGuardando(estado);
    setError('');
    try {
      const { data } = await api.post<Respuesta>('/users/disponibilidad/', { estado });
      setActual(data);
    } catch (e) {
      setError(mensajeDeError(e, 'No se guardó. Revisa tu señal y toca de nuevo.'));
    } finally {
      setGuardando(null);
    }
  };

  const operativo = actual && actual.estado !== 'UNAVAILABLE';
  const detalle = !actual ? 'Consultando tu estado…'
    : operativo && actual.vence ? `La central cuenta contigo hasta las ${hora(actual.vence)}`
      : actual.vencida ? 'Tu estado venció. Márcalo de nuevo si puedes salir.'
        : 'La central no cuenta contigo ahora';

  return (
    <View style={styles.caja}>
      <Text style={styles.titulo}>¿Puedes salir?</Text>
      <Text style={[styles.detalle, actual?.vencida && { color: colors.warning }]}>{detalle}</Text>
      {OPCIONES.map(op => {
        const marcado = actual?.estado === op.id;
        const relleno = op.id === 'UNAVAILABLE' ? colors.gray[300] : colors.successFill;
        return (
          <Pressable
            key={op.id}
            accessibilityRole="radio"
            aria-checked={marcado}
            aria-busy={guardando === op.id}
            onPress={() => marcar(op.id)}
            style={({ pressed }) => [
              styles.boton,
              marcado && { backgroundColor: relleno, borderColor: colors.white },
              (pressed || guardando === op.id) && { opacity: 0.6 },
            ]}
          >
            <Ionicons name={op.icono} size={28} color={marcado ? colors.white : colors.textMuted} />
            <Text style={[styles.botonTexto, !marcado && { color: colors.textMuted }]}>{op.label}</Text>
            {marcado && <Ionicons name="checkmark" size={26} color={colors.white} />}
          </Pressable>
        );
      })}
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  caja: { gap: spacing.sm, width: '100%', maxWidth: 520, alignSelf: 'center' },
  titulo: { ...typography.h2, color: colors.text },
  detalle: { ...typography.bodySmall, color: colors.textMuted, marginBottom: spacing.sm },
  boton: {
    minHeight: touch + 16, flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingHorizontal: spacing.lg, borderRadius: borderRadius.md, borderWidth: 2,
    borderColor: colors.border, backgroundColor: colors.surface,
  },
  botonTexto: { ...typography.h3, color: colors.white, flex: 1 },
  error: { ...typography.bodySmall, color: colors.danger },
});

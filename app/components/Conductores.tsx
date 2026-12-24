import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import api, { asList } from '../services/api';
import { borderRadius, colors, spacing, touch, typography } from '../theme/colors';
import { mensajeDeError } from '../utils/enVivo';

/** El jefe marca quién puede conducir este carro. */
export default function Conductores({ carroId, companiaId }: { carroId: number; companiaId: number }) {
  const [gente, setGente] = useState<any[]>([]);
  const [marcados, setMarcados] = useState<number[] | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let vivo = true;
    setMarcados(null);
    setError('');
    Promise.all([api.get('/users/'), api.get(`/units/${carroId}/conductores/`)]).then(([u, c]) => {
      if (!vivo) return;
      setGente(asList(u.data).filter(p => p.company === companiaId && p.is_active !== false));
      setMarcados(asList(c.data).map(x => x.usuario));
    }).catch(e => { if (vivo) setError(mensajeDeError(e, 'No se pudieron cargar los conductores.')); });
    return () => { vivo = false; };
  }, [carroId, companiaId]);

  const alternar = async (id: number) => {
    if (!marcados || guardando) return;
    const antes = marcados;
    const usuarios = antes.includes(id) ? antes.filter(x => x !== id) : [...antes, id];
    setMarcados(usuarios);
    setGuardando(true);
    setError('');
    try {
      await api.post(`/units/${carroId}/conductores/`, { usuarios });
    } catch (e) {
      setMarcados(antes);
      setError(mensajeDeError(e, 'No se guardó el cambio.'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <View style={styles.caja}>
      <Text style={styles.titulo}>Conductores habilitados</Text>
      {marcados && gente.length === 0 && <Text style={styles.nota}>Esta compañía no tiene gente registrada.</Text>}
      <View style={styles.lista}>
        {marcados && gente.map(p => {
          const si = marcados.includes(p.id);
          return (
            <Pressable
              key={p.id}
              accessibilityRole="checkbox"
              aria-checked={si}
              onPress={() => alternar(p.id)}
              style={[styles.persona, si && styles.si]}
            >
              <Text style={styles.nombre}>{`${p.first_name || ''} ${p.last_name || ''}`.trim() || p.email}</Text>
            </Pressable>
          );
        })}
      </View>
      {!!error && <Text style={[styles.nota, { color: colors.danger }]}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  caja: { gap: spacing.sm, padding: spacing.md, marginHorizontal: spacing.md, marginBottom: spacing.md, borderRadius: borderRadius.md, backgroundColor: colors.surface },
  titulo: { ...typography.label, color: colors.text },
  nota: { ...typography.bodySmall, color: colors.textMuted },
  lista: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  persona: { minHeight: touch, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: borderRadius.sm, borderWidth: 1, borderColor: colors.border },
  si: { backgroundColor: colors.successFill, borderColor: colors.success },
  nombre: { ...typography.bodySmall, color: colors.text },
});

import { useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FilePlus, FileText, Search, X } from 'lucide-react-native';
import type { VaultIndexer } from '@git-notes/core';

interface MobileSearchModalProps {
  visible: boolean;
  indexer: VaultIndexer;
  onClose: () => void;
  onSelectNote: (path: string) => void;
  onCreateNote: (title: string) => void;
}

/** Full-text quick switcher over the shared VaultIndexer. */
export function MobileSearchModal({
  visible,
  indexer,
  onClose,
  onSelectNote,
  onCreateNote,
}: MobileSearchModalProps) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (visible) setQuery('');
  }, [visible]);

  const results = useMemo(() => {
    if (!visible) return [];
    return query.trim() ? indexer.search(query, 20) : indexer.listAllNotes(20);
  }, [query, indexer, visible]);

  const trimmed = query.trim();
  const showCreate =
    trimmed.length > 0 &&
    !results.some((hit) => hit.title.toLowerCase() === trimmed.toLowerCase());

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Search size={18} color="#78716c" />
          <TextInput
            autoFocus
            value={query}
            onChangeText={setQuery}
            placeholder="Search notes or type to create..."
            placeholderTextColor="#a8a29e"
            style={styles.input}
          />
          <TouchableOpacity onPress={onClose} style={{ padding: 4 }}>
            <X size={20} color="#57534e" />
          </TouchableOpacity>
        </View>

        <FlatList
          data={results}
          keyExtractor={(item) => item.path}
          keyboardShouldPersistTaps="handled"
          ListFooterComponent={
            showCreate ? (
              <TouchableOpacity
                style={styles.createRow}
                onPress={() => {
                  onCreateNote(trimmed);
                  onClose();
                }}
              >
                <FilePlus size={18} color="#4f46e5" />
                <Text style={styles.createText}>Create &quot;{trimmed}&quot;</Text>
              </TouchableOpacity>
            ) : undefined
          }
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.row}
              onPress={() => {
                onSelectNote(item.path);
                onClose();
              }}
            >
              <FileText size={16} color="#a8a29e" style={{ marginTop: 2 }} />
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>{item.title}</Text>
                <Text numberOfLines={1} style={styles.snippet}>
                  {trimmed ? item.snippet : item.path}
                </Text>
              </View>
            </TouchableOpacity>
          )}
        />
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FAF9F6' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#e7e5e4',
    backgroundColor: '#fff',
  },
  input: { flex: 1, fontSize: 15, color: '#1c1917' },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: '#f5f5f4',
  },
  title: { fontSize: 15, fontWeight: '600', color: '#1c1917' },
  snippet: { fontSize: 12, color: '#78716c', marginTop: 2 },
  createRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 15,
  },
  createText: { fontSize: 14, fontWeight: '600', color: '#4f46e5' },
});

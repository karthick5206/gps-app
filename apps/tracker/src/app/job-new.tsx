import { Stack, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Button, Card } from '@/components/ui';
import { JS, herePosition, jobsApi, jobsCache, type PhoneJobs } from '@/lib/jobs';
import { getToken } from '@/lib/state';
import { serverText } from '@/lib/strings';
import { useColors } from '@/lib/theme';

/** Walk-in job made on the phone: waits for the office's approval; the current location is the job's place. */
export default function NewJobScreen() {
  const c = useColors();
  const [data, setData] = useState<PhoneJobs | null>(jobsCache.get());
  const [typeId, setTypeId] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [custQ, setCustQ] = useState('');

  useEffect(() => {
    void (async () => {
      const t = await getToken();
      if (!t) return;
      const next = await jobsApi.list(t).catch(() => null);
      if (next) {
        jobsCache.set(next);
        setData(next);
      }
    })();
  }, []);

  const types = (data?.types ?? []).filter((x) => x.isActive);
  const chosenType = typeId ?? types[0]?.id ?? null;
  const customers = (data?.customers ?? []).filter((x) => !custQ.trim() || x.name.toLowerCase().includes(custQ.trim().toLowerCase())).slice(0, 8);
  const input = [styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.card }];

  const submit = async () => {
    if (!chosenType || !title.trim()) return Alert.alert(JS.newJobTitle, `${JS.jobType} / ${JS.jobTitle}`);
    const token = await getToken();
    if (!token) return;
    setBusy(true);
    try {
      const cust = data?.customers.find((x) => x.id === customerId);
      const pos = cust?.lat != null && cust.lng != null ? { lat: cust.lat, lng: cust.lng } : await herePosition();
      const next = await jobsApi.create(token, {
        typeId: chosenType,
        title: title.trim(),
        customerId,
        contactName: name.trim() || null,
        contactMobile: mobile.trim() || null,
        address: address.trim() || cust?.address || null,
        lat: pos?.lat ?? null,
        lng: pos?.lng ?? null,
        note: note.trim() || null,
      });
      jobsCache.set(next);
      router.back();
    } catch (e) {
      Alert.alert(JS.newJobTitle, e instanceof Error ? serverText(e.message) : JS.error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={{ backgroundColor: c.background }} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <Stack.Screen options={{ title: JS.newJobTitle }} />
        <Body muted>{JS.newJobHint}</Body>
        <Card style={{ gap: 10 }}>
          <Text style={[styles.label, { color: c.text }]}>{JS.jobType}</Text>
          <View style={styles.chips}>
            {types.map((x) => {
              const on = x.id === chosenType;
              return (
                <Pressable key={x.id} accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={() => setTypeId(x.id)} style={[styles.option, { borderColor: on ? x.color : c.border, backgroundColor: on ? c.primarySoft : c.card }]}>
                  <Text style={{ color: c.text, fontWeight: on ? '700' : '400' }}>{x.name}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={[styles.label, { color: c.text }]}>{JS.jobTitle}</Text>
          <TextInput value={title} onChangeText={setTitle} maxLength={120} style={input} />
        </Card>
        <Card style={{ gap: 10 }}>
          <Text style={[styles.label, { color: c.text }]}>{JS.customer}</Text>
          {data?.customers.length ? (
            <>
              <TextInput value={custQ} onChangeText={setCustQ} placeholder="Search" placeholderTextColor={c.muted} style={input} />
              <View style={styles.chips}>
                {customers.map((x) => {
                  const on = x.id === customerId;
                  return (
                    <Pressable
                      key={x.id}
                      onPress={() => {
                        setCustomerId(on ? null : x.id);
                        if (!on) {
                          setName(x.name);
                          setMobile(x.mobile?.replace(/^\+91/, '') ?? '');
                          setAddress(x.address ?? '');
                          if (!title) setTitle(x.name);
                        }
                      }}
                      style={[styles.option, { borderColor: on ? c.primary : c.border, backgroundColor: on ? c.primarySoft : c.card }]}
                    >
                      <Text style={{ color: on ? c.primary : c.text }}>{x.name}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}
          <TextInput value={name} onChangeText={setName} placeholder={JS.customerName} placeholderTextColor={c.muted} maxLength={80} style={input} />
          <TextInput value={mobile} onChangeText={setMobile} placeholder={JS.mobile} placeholderTextColor={c.muted} keyboardType="phone-pad" maxLength={14} style={input} />
          <TextInput value={address} onChangeText={setAddress} placeholder={JS.address} placeholderTextColor={c.muted} maxLength={300} style={input} />
          <Body muted>{JS.here}</Body>
        </Card>
        <Card style={{ gap: 8 }}>
          <Text style={[styles.label, { color: c.text }]}>{JS.note}</Text>
          <TextInput value={note} onChangeText={setNote} multiline maxLength={1000} style={[...input, { minHeight: 80, textAlignVertical: 'top' }]} />
        </Card>
        <Button title={JS.create} onPress={() => void submit()} busy={busy} disabled={!title.trim() || !chosenType} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 12, paddingBottom: 60 },
  label: { fontSize: 16, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  option: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, minHeight: 46 },
});

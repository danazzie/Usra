import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { View } from 'react-native';

import { api } from '@/api/client';
import { ActionButton } from '@/components/screen';
import { InlineError } from '@/components/states';
import { TextField } from '@/components/text-field';

const validDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const validTime = (s: string) => s === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

type Props = {
  /** The one being changed; none for a new one. */
  event?: { id: string; title: string; date: string; time: string | null; place: string | null; notes: string | null };
  personId?: string;
  startDate?: string;
  /** With the day, when something was saved. */
  onDone: (savedOn?: string) => void;
};

/** TD5: something for the calendar, typed in by hand. */
export function EventForm({ event, personId, startDate, onDone }: Props) {
  const client = useQueryClient();
  const [title, setTitle] = useState(event?.title ?? '');
  const [date, setDate] = useState(event?.date ?? startDate ?? '');
  const [time, setTime] = useState(event?.time ?? '');
  const [place, setPlace] = useState(event?.place ?? '');
  const [notes, setNotes] = useState(event?.notes ?? '');
  const [tried, setTried] = useState(false);
  const save = useMutation({
    mutationFn: () => {
      const body = { title: title.trim(), date, time: time || null, ...(place.trim() ? { place: place.trim() } : {}), ...(notes.trim() ? { notes: notes.trim() } : {}) };
      return event ? api(`/events/${event.id}`, { method: 'PUT', body }) : api('/events', { body: { ...body, personId } });
    },
    onSuccess: async () => { await client.invalidateQueries(); onDone(date.trim()); },
  });
  const ready = !!title.trim() && validDate(date) && validTime(time) && (!!event || !!personId);
  const submit = () => { setTried(true); if (ready && !save.isPending) save.mutate(); };
  return (
    <View className="gap-3 px-5 pt-5">
      <TextField label="What" value={title} onChangeText={setTitle} maxLength={200} placeholder="Dentist for Omar" />
      {tried && !title.trim() && <InlineError error="Say what it is." />}
      <View className="flex-row gap-2.5">
        <View className="flex-1"><TextField label="Date (YYYY-MM-DD)" value={date} onChangeText={setDate} maxLength={10} autoCapitalize="none" placeholder="2027-01-06" /></View>
        <View className="w-32"><TextField label="Time (optional)" value={time} onChangeText={setTime} maxLength={5} placeholder="15:30" /></View>
      </View>
      {(tried || date.length === 10) && !validDate(date) && <InlineError error="Write the date like 2027-01-06." />}
      {(tried || time.length === 5) && !validTime(time) && <InlineError error="Write the time like 15:30." />}
      <TextField label="Where (optional)" value={place} onChangeText={setPlace} maxLength={300} />
      <TextField label="Notes (optional)" value={notes} onChangeText={setNotes} maxLength={2000} multiline />
      {tried && !event && !personId && <InlineError error="Choose who it is for." />}
      <InlineError error={save.error} />
      <View className="flex-row gap-2.5 pt-2">
        <ActionButton quiet label="Cancel" onPress={() => onDone()} />
        <ActionButton label={save.isPending ? 'Saving…' : 'Save'} onPress={submit} />
      </View>
    </View>
  );
}

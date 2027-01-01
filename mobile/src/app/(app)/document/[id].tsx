import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import * as Linking from 'expo-linking';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { api, API_URL } from '@/api/client';
import type { Finding, InboxDetail } from '@/api/types';
import { Avatar } from '@/components/avatar';
import { CheckRow } from '@/components/check-row';
import { FollowUps } from '@/components/follow-ups';
import { Icon } from '@/components/icons';
import { DateField, TimeField } from '@/components/date-field';
import { ActionButton, PushedScreen, Title } from '@/components/screen';
import { ErrorState, InlineError, Loading } from '@/components/states';
import { Tag } from '@/components/status';
import { TextField } from '@/components/text-field';
import { useInboxItem } from '@/state/inbox';
import { addDays, clock, dayLabel, usePeople, useToday } from '@/state/people';
import { colors } from '@/theme/colors';
import { section } from '@/theme/web';

const kindWords: Record<string, string> = {
  appointment: 'Appointment', visit: 'Visit', check_up: 'Check-up', referral: 'Referral', renewal: 'Renewal', order: 'Order',
  medication: 'Medicine', allergy: 'Allergy', condition: 'Condition', test_result: 'Result', immunisation_record: 'Vaccination',
  instruction: 'Instruction', contact: 'Contact', coverage: 'Insurance', prescription_optical: 'Glasses or lenses',
};
const goesToCalendar = new Set(['appointment', 'visit', 'check_up', 'referral', 'renewal', 'order']);

type Edit = { keep: boolean; label: string; date: string; time: string; place: string; details: string };
const editFrom = (f: Finding): Edit => ({
  // Unsure readings start unticked, so nothing doubtful is saved by accident.
  keep: !f.flags.includes('low_confidence'),
  label: f.label, date: f.date ?? '', time: f.time ?? '', place: f.place ?? '', details: f.details ?? '',
});
const validDate = (s: string) => s === '' || (/^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)));
const white = { backgroundColor: colors.white };
const validTime = (s: string) => s === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

function whenText(f: { date: string | null; time: string | null; due_within_days?: number | null; flags?: string[] }, today: string, documentDate: string | null) {
  if (f.date) return `${dayLabel(f.date, today)}${f.time ? `, ${clock(f.time)}` : ''}`;
  if (f.flags?.includes('recommended') && f.due_within_days) return `By ${dayLabel(addDays(documentDate ?? today, f.due_within_days), today)}`;
  return null;
}

/** The file itself: a photo, the text of a sample, or a PDF to open. */
function Original({ doc }: { doc: InboxDetail }) {
  const url = doc.file ? `${API_URL}${doc.file}` : null;
  const text = useQuery({
    queryKey: ['inbox', doc.id, 'text'],
    enabled: !!url && doc.contentType === 'text/plain',
    queryFn: () => fetch(url!).then((r) => r.text()),
    staleTime: Infinity,
  });
  const [open, setOpen] = useState(doc.state !== 'filed');
  if (!url) return null;
  if (doc.contentType.startsWith('image/')) {
    return (
      <PressableFeedback onPress={() => Linking.openURL(url)} accessibilityRole="button" accessibilityLabel="Open the photo full size" style={{ borderRadius: 14 }}>
        <Image source={{ uri: url }} accessibilityLabel="The document" contentFit="contain" style={{ width: '100%', height: 380, borderRadius: 14, backgroundColor: colors.artBackground }} />
        <Text className="pt-2 text-center font-semibold text-[13px] text-wine">Open full size</Text>
      </PressableFeedback>
    );
  }
  if (doc.contentType === 'application/pdf') {
    return (
      <PressableFeedback onPress={() => Linking.openURL(url)} accessibilityRole="button" className="flex-row items-center gap-3 bg-soft px-4 py-4" style={{ borderRadius: 14 }}>
        <Icon name="doc" color={colors.wine} />
        <Text className="flex-1 text-start font-semibold text-[15px] text-ink">Open the PDF</Text>
        <Icon name="chevron" color={colors.ink3} size={18} />
      </PressableFeedback>
    );
  }
  return (
    <View className="bg-soft px-4 py-3.5" style={{ borderRadius: 14 }}>
      <PressableFeedback onPress={() => setOpen(!open)} accessibilityRole="button" className="min-h-9 flex-row items-center justify-between">
        <Text className="font-semibold text-sm text-ink-2">{doc.channel === 'voice' ? 'What you said' : 'The document'}</Text>
        <Text className="font-semibold text-sm text-wine">{open ? 'Hide' : 'Show'}</Text>
      </PressableFeedback>
      {open && <Text selectable className="pt-1 font-normal text-[14px] leading-[20px] text-ink">{text.data ?? ''}</Text>}
    </View>
  );
}

/** A letter in Arabic: each line as written, with plain English under it, so someone can compare them. */
function Translation({ doc }: { doc: InboxDetail }) {
  const [open, setOpen] = useState(doc.state !== 'filed');
  if (doc.language === 'en') return null;
  const lines = doc.translation;
  return (
    <View className="px-5 pt-6">
      <Text accessibilityRole="header" {...section} className="text-start font-bold text-[17px] text-ink">In plain English</Text>
      <Text className="mt-0.5 text-start font-normal text-[15px] leading-[21px] text-ink-2">
        {lines ? 'This letter is in Arabic. Usra put it into English to help you read it. It can be wrong, so the Arabic is what counts.' : 'This letter is in Arabic, and Usra couldn’t put all of it into English. Ask someone who reads Arabic before you rely on it.'}
      </Text>
      {doc.translationChecked && <View className="mt-2 flex-row"><Tag tone="ok" text="Compared with the original" /></View>}
      {lines && <PressableFeedback onPress={() => setOpen(!open)} accessibilityRole="button" className="min-h-11 justify-center self-start"><Text className="font-bold text-[15px] text-wine">{open ? 'Hide it' : 'Show it line by line'}</Text></PressableFeedback>}
      {open && lines?.map((l, i) => (
        <View key={i} className="gap-1 border-b border-rule py-3">
          <Text selectable {...({ lang: doc.language } as object)} className="font-normal text-[17px] leading-[28px] text-ink" style={{ writingDirection: 'rtl', textAlign: 'right' }}>{l.original}</Text>
          <Text selectable className="text-start font-normal text-[15px] leading-[21px] text-ink-2">{l.english}</Text>
        </View>
      ))}
    </View>
  );
}

/** IN3: one thing Usra found, with the exact words it came from. Can be corrected or left out. */
function FindingCard({ finding, edit, onChange, today, documentDate, voice, tried }: { tried: boolean;
  voice: boolean; finding: Finding; edit: Edit; onChange: (e: Edit) => void; today: string; documentDate: string | null;
}) {
  const [editing, setEditing] = useState(false);
  const shown = { ...finding, label: edit.label, date: edit.date || null, time: edit.time || null, place: edit.place || null, details: edit.details || null };
  const when = whenText(shown, today, documentDate);
  const recommended = finding.flags.includes('recommended');
  return (
    <View className={`p-4 ${edit.keep ? 'bg-soft' : 'border border-rule bg-white'}`} style={{ borderRadius: 18 }}>
      <View className="flex-row items-start gap-3">
        <PressableFeedback
          onPress={() => onChange({ ...edit, keep: !edit.keep })}
          accessibilityRole="checkbox"
          aria-checked={edit.keep}
          accessibilityLabel={`Keep ${edit.label}`}
          className="pt-0.5"
          hitSlop={8}
        >
          <View className={`size-[26px] items-center justify-center rounded-md ${edit.keep ? 'bg-wine' : 'border-2 border-ink-3'}`}>
            {edit.keep && <Icon name="check" color={colors.white} size={16} strokeWidth={2.8} />}
          </View>
        </PressableFeedback>
        <View className="flex-1">
          <Text className="text-start font-semibold text-[12.5px] text-ink-3">{kindWords[finding.kind] ?? 'Note'}</Text>
          <Text className={`text-start font-bold text-[17px] leading-[22px] ${edit.keep ? 'text-ink' : 'text-ink-3'}`}>{shown.label}</Text>
          {when && <Text className="mt-0.5 text-start font-normal text-[15px] text-ink">{when}</Text>}
          {shown.place && <Text className="text-start font-normal text-[15px] text-ink">{shown.place}</Text>}
          {shown.details && <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{shown.details}</Text>}
          <View className="mt-1.5 flex-row flex-wrap gap-1.5">
            {recommended && <Tag tone="wait" text="Recommended, not booked" />}
            {finding.flags.includes('low_confidence') && <Tag tone="wait" text={voice ? 'Not clear' : 'Hard to read'} />}
            {finding.flags.includes('in_the_past') && <Tag tone="soft" text="Already happened: record only" />}
          </View>
          <Text className={`mt-2 text-start font-normal text-[13.5px] leading-[19px] text-ink-2 ${finding.quoteEnglish ? '' : 'italic'}`}>
            {/* The isolate marks (U+2067, U+2069) keep the quotation marks on the right sides of Arabic text. */}
            {voice ? 'You said' : 'From the document'}{finding.page > 1 ? `, page ${finding.page}` : ''}: {finding.quoteEnglish ? `\u2067“${finding.quote}”\u2069` : `“${finding.quote}”`}
          </Text>
          {finding.quoteEnglish && <Text className="text-start font-normal text-[13.5px] leading-[19px] text-ink-2">In English: “{finding.quoteEnglish}”</Text>}
        </View>
      </View>
      {editing ? (
        <View className="mt-3 gap-2.5">
          <TextField label="What" value={edit.label} onChangeText={(label) => onChange({ ...edit, label })} maxLength={200} style={white} error={edit.label.trim() ? null : 'Say what it is.'} />
          <DateField optional white label="Date" value={edit.date} onChange={(date) => onChange({ ...edit, date })} />
          <TimeField white tried={tried} label="Time" value={edit.time} onChange={(time) => onChange({ ...edit, time })} />
          <TextField label="Where" value={edit.place} onChangeText={(place) => onChange({ ...edit, place })} maxLength={300} style={white} />
          <TextField label="Notes" value={edit.details} onChangeText={(details) => onChange({ ...edit, details })} maxLength={2000} multiline style={white} />
          <PressableFeedback onPress={() => setEditing(false)} accessibilityRole="button" className="min-h-11 justify-center self-start">
            <Text className="font-bold text-[15px] text-wine">Done</Text>
          </PressableFeedback>
        </View>
      ) : (
        <PressableFeedback onPress={() => setEditing(true)} accessibilityRole="button" accessibilityLabel={`Correct ${edit.label}`} className="ms-[38px] mt-1 min-h-11 justify-center self-start">
          <Text className="font-bold text-[15px] text-wine">Correct it</Text>
        </PressableFeedback>
      )}
    </View>
  );
}

/** IN2 / IN5: whose document this is. */
function OwnerPicker({ doc, onPick, busy }: { doc: InboxDetail; onPick: (id: string) => void; busy: boolean }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Who is this for?" className="flex-row flex-wrap gap-2">
      {doc.owners.map((o) => {
        const selected = o.id === doc.personId;
        return (
          <PressableFeedback
            key={o.id}
            onPress={() => !selected && onPick(o.id)}
            isDisabled={busy}
            accessibilityRole="radio"
            aria-checked={selected}
            accessibilityLabel={`${o.name}, ${o.label}`}
            className={`min-h-11 flex-row items-center gap-2 rounded-full pe-4 ps-1.5 ${selected ? 'bg-wine' : 'bg-soft'}`}
          >
            <Avatar who={o.id} size={32} />
            <Text className={`font-semibold text-[15px] ${selected ? 'text-white' : 'text-ink'}`}>{o.name}</Text>
          </PressableFeedback>
        );
      })}
    </View>
  );
}

function Review({ doc }: { doc: InboxDetail }) {
  const client = useQueryClient();
  const today = useToday();
  const voice = doc.channel === 'voice';
  const pending = doc.findings.filter((f) => f.status === 'pending');
  const [edits, setEdits] = useState<Record<string, Edit>>(() => Object.fromEntries(pending.map((f) => [f.id, editFrom(f)])));
  const kept = pending.filter((f) => edits[f.id]?.keep);
  const toCalendar = kept.filter((f) => goesToCalendar.has(f.kind) && ((edits[f.id].date && edits[f.id].date >= today) || (f.flags.includes('recommended') && f.due_within_days)));
  const invalid = Object.values(edits).some((e) => !validDate(e.date) || !validTime(e.time) || !e.label.trim());
  const foreign = doc.language !== 'en' && !!doc.translation && !doc.translationChecked;
  const [compared, setCompared] = useState(false);
  const file = useMutation({
    mutationFn: () => api<{ facts: number; events: number }>(`/inbox/${doc.id}/file`, {
      body: {
        translationChecked: compared,
        choices: pending.map((f) => {
          const e = edits[f.id];
          return { id: f.id, keep: e.keep, label: e.label.trim(), date: e.date || null, time: e.time || null, place: e.place.trim() || null, details: e.details.trim() || null };
        }),
      },
    }),
    onSuccess: () => client.invalidateQueries(),
  });

  const [tried, setTried] = useState(false);
  const footer = (
    <ActionButton
      busy={file.isPending}
      label={file.isPending ? 'Filing…' : kept.length === 0 ? `File the ${voice ? 'note' : 'document'} only` : `File ${kept.length === 1 ? 'it' : `these ${kept.length}`}`}
      onPress={() => { setTried(true); if (!invalid && (!foreign || compared)) file.mutate(); }}
    />
  );
  return (
    <>
      <View className="gap-3 px-5 pt-6">
        <Text accessibilityRole="header" {...section} className="text-start font-bold text-[17px] text-ink">{voice ? 'Did Usra get this right?' : 'Did Usra read this right?'}</Text>
        <Text className="-mt-1 text-start font-normal text-[15px] leading-[21px] text-ink-2">
          Untick anything you don’t want kept, and correct what’s wrong. Nothing is saved until you file it.
        </Text>
        {pending.length === 0 && <Text className="text-start font-normal text-[15px] text-ink-2">Usra found nothing to add. You can still file the {voice ? 'note' : 'document'}.</Text>}
        {pending.map((f) => (
          <FindingCard key={f.id} tried={tried} finding={f} edit={edits[f.id]} onChange={(e) => setEdits({ ...edits, [f.id]: e })} voice={voice} today={today} documentDate={doc.documentDate} />
        ))}
        {tried && invalid && <InlineError error="Something above needs fixing. Each one needs a name, and a time needs am or pm, like 3:30 pm." />}
        {toCalendar.length > 0 && (
          <View className="flex-row items-center gap-2 pt-1">
            <Icon name="today" color={colors.ink2} size={18} />
            <Text className="flex-1 text-start font-normal text-sm leading-5 text-ink-2">
              {toCalendar.length === 1 ? 'The date goes' : `${toCalendar.length} dates go`} into the family calendar.
            </Text>
          </View>
        )}
        {foreign && <CheckRow on={compared} title="I compared the English with the Arabic" note="Or someone who reads Arabic did" onPress={() => setCompared(!compared)} />}
        {tried && foreign && !compared && <InlineError error="Compare the two first, then tick the box." />}
        <InlineError error={file.error} />
      </View>
      <View className="px-5 pt-6">{footer}</View>
    </>
  );
}

function Filed({ doc }: { doc: InboxDetail }) {
  const router = useRouter();
  const today = useToday();
  const kept = doc.findings.filter((f) => f.status === 'approved');
  return (
    <View className="gap-3 px-5 pt-6">
      <FollowUps documentId={doc.id} voice={doc.channel === 'voice'} />
      <Text accessibilityRole="header" {...section} className="pt-2 text-start font-bold text-[17px] text-ink">Saved from this {doc.channel === 'voice' ? 'note' : 'document'}</Text>
      {kept.length === 0 && <Text className="text-start font-normal text-[15px] text-ink-2">Only the {doc.channel === 'voice' ? 'note' : 'document'} itself was kept.</Text>}
      {kept.map((f, i) => {
        const when = whenText(f, today, doc.documentDate);
        const body = (
          <>
            <View className="flex-1">
              <Text className="text-start font-semibold text-[12.5px] text-ink-3">{kindWords[f.kind] ?? 'Note'}</Text>
              <Text className="text-start font-bold text-base leading-[21px] text-ink">{f.label}</Text>
              {(when || f.place) && <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{[when, f.place].filter(Boolean).join(' · ')}</Text>}
            </View>
            {f.eventId && <Icon name="chevron" color={colors.ink3} size={18} />}
          </>
        );
        const className = `min-h-[56px] flex-row items-center gap-3 py-3 ${i === kept.length - 1 ? '' : 'border-b border-rule'}`;
        return f.eventId ? (
          <PressableFeedback key={f.id} onPress={() => router.push(`/event/${f.eventId}`)} accessibilityRole="button" className={className}>{body}</PressableFeedback>
        ) : <View key={f.id} className={className}>{body}</View>;
      })}
    </View>
  );
}

function DocumentScreen({ doc, again, emergency }: { doc: InboxDetail; again: boolean; emergency: string | null }) {
  const router = useRouter();
  const client = useQueryClient();
  const today = useToday();
  const { name } = usePeople();
  const word = doc.channel === 'voice' ? 'note' : 'document';
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [moving, setMoving] = useState(false);
  const refresh = () => client.invalidateQueries({ queryKey: ['inbox'] });
  const setOwner = useMutation({ mutationFn: (personId: string) => api(`/inbox/${doc.id}`, { method: 'PATCH', body: { personId } }), onSuccess: () => { setMoving(false); return refresh(); } });
  const retry = useMutation({ mutationFn: () => api(`/inbox/${doc.id}/read`, { method: 'POST' }), onSuccess: refresh });
  const remove = useMutation({
    mutationFn: () => api(`/inbox/${doc.id}`, { method: 'DELETE' }),
    onSuccess: async () => { await client.invalidateQueries(); router.back(); },
  });

  return (
    <PushedScreen>
      <Title note={`Added ${dayLabel(doc.addedOn, today) === 'Today' ? 'today' : dayLabel(doc.addedOn, today)}${doc.personId ? ` · for ${name(doc.personId)}` : ''}`}>{doc.title}</Title>

      {/* US4: shown before anything else. Usra can't help in an emergency. */}
      {emergency && (
        <View accessibilityRole="alert" className="mx-5 mt-4 gap-3 bg-wine p-4" style={{ borderRadius: 18 }}>
          <Text className="text-start font-bold text-[17px] leading-[23px] text-white">If someone may be in danger, call {emergency} now.</Text>
          <Text className="text-start font-normal text-[15px] leading-[21px] text-white">Usra can’t help in an emergency. Your note is saved.</Text>
          <PressableFeedback onPress={() => Linking.openURL(`tel:${emergency}`)} accessibilityRole="button" className="min-h-12 flex-row items-center justify-center gap-2 rounded-full bg-white">
            <Icon name="phone" color={colors.wine} size={19} />
            <Text className="font-bold text-base text-wine">Call {emergency}</Text>
          </PressableFeedback>
        </View>
      )}

      {again && (
        <View accessibilityLiveRegion="polite" className="mx-5 mt-4 bg-ok px-4 py-3" style={{ borderRadius: 14 }}>
          <Text className="text-start font-semibold text-[15px] leading-[21px] text-ok-ink">You already added this one. Nothing was added twice.</Text>
        </View>
      )}

      <View className="px-5 pt-5"><Original doc={doc} /></View>
      {doc.state !== 'reading' && doc.state !== 'problem' && <Translation doc={doc} />}

      {doc.state === 'reading' && (
        <View accessibilityLiveRegion="polite" className="flex-row items-center gap-2.5 px-5 pt-6">
          <ActivityIndicator color={colors.wine} />
          <Text className="flex-1 font-normal text-[15px] text-ink-2">Usra is reading it, looking for names, dates and places…</Text>
        </View>
      )}

      {doc.state === 'problem' && (
        <View className="mx-5 mt-6 gap-3 bg-wait p-4" style={{ borderRadius: 18 }}>
          <Text className="text-start font-semibold text-[15px] leading-[21px] text-wait-ink">{doc.note ?? 'Usra couldn’t read this one.'}</Text>
          <View className="flex-row"><ActionButton label={retry.isPending ? 'Starting…' : 'Try again'} onPress={() => retry.mutate()} /></View>
          <InlineError error={retry.error} />
        </View>
      )}

      {doc.state !== 'reading' && doc.state !== 'problem' && doc.note && doc.state !== 'filed' && (
        <Text className="px-5 pt-5 text-start font-normal text-[15px] leading-[22px] text-ink">{doc.note}</Text>
      )}

      {(doc.state === 'owner' || moving) && (
        <View className="gap-2.5 px-5 pt-6">
          <Text accessibilityRole="header" {...section} className="text-start font-bold text-[17px] text-ink">Who is this for?</Text>
          <OwnerPicker doc={doc} onPick={(id) => setOwner.mutate(id)} busy={setOwner.isPending} />
          <InlineError error={setOwner.error} />
        </View>
      )}

      {doc.state === 'review' && !moving && <Review key={doc.personId} doc={doc} />}
      {doc.state === 'filed' && <Filed doc={doc} />}

      <View className="gap-1 px-5 pt-8">
        {doc.personId && doc.canMove && !moving && (
          <PressableFeedback onPress={() => setMoving(true)} accessibilityRole="button" className="min-h-11 justify-center self-start">
            <Text className="font-bold text-[15px] text-wine">It’s for someone else</Text>
          </PressableFeedback>
        )}
        {confirmRemove ? (
          <View accessibilityLiveRegion="polite" className="gap-3 bg-soft p-4" style={{ borderRadius: 18 }}>
            <Text className="text-start font-semibold text-[15px] leading-[21px] text-ink">
              {doc.state === 'filed' ? `Remove this ${word}? What was saved from it leaves the record and the calendar, and the file is deleted.` : `Remove this ${word}? The file is deleted.`}
            </Text>
            <View className="flex-row gap-2.5">
              <ActionButton quiet label="Keep it" onPress={() => setConfirmRemove(false)} />
              <ActionButton label={remove.isPending ? 'Removing…' : 'Remove'} onPress={() => remove.mutate()} />
            </View>
            <InlineError error={remove.error} />
          </View>
        ) : (
          <PressableFeedback onPress={() => setConfirmRemove(true)} accessibilityRole="button" className="min-h-11 justify-center self-start">
            <Text className="font-bold text-[15px] text-wine">Remove {word}</Text>
          </PressableFeedback>
        )}
      </View>
    </PushedScreen>
  );
}

export default function DocumentRoute() {
  const { id, again, urgent } = useLocalSearchParams<{ id: string; again?: string; urgent?: string }>();
  const doc = useInboxItem(id);
  if (doc.isPending) return <PushedScreen><Loading /></PushedScreen>;
  if (doc.isError) return <ErrorState error={doc.error} onRetry={() => doc.refetch()} />;
  return <DocumentScreen key={`${doc.data.id}-${doc.data.state}`} doc={doc.data} again={again === '1'} emergency={urgent === '999' ? urgent : null} />;
}

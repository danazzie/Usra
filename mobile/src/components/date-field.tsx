import { PressableFeedback } from 'heroui-native';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { Icon } from '@/components/icons';
import { TextButton } from '@/components/small-button';
import { InlineError } from '@/components/states';
import { TextField } from '@/components/text-field';
import { clock, useToday } from '@/state/people';
import { colors } from '@/theme/colors';

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const words = (day: string, o: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const validDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

function Arrow({ label, back, onPress, off }: { label: string; back?: boolean; onPress: () => void; off?: boolean }) {
  return (
    <PressableFeedback onPress={onPress} isDisabled={off} accessibilityRole="button" accessibilityLabel={label} className={`size-11 items-center justify-center ${off ? 'opacity-30' : ''}`}>
      <Icon name={back ? 'back' : 'chevron'} color={colors.wine} size={20} strokeWidth={2.2} />
    </PressableFeedback>
  );
}

type Props = {
  label: string;
  /** "2027-01-06", or "" for none. */
  value: string;
  onChange: (day: string) => void;
  /** Days outside these can't be picked. */
  min?: string;
  max?: string;
  optional?: boolean;
  /** On a tinted card. */
  white?: boolean;
  error?: string | null;
};

/** A date, picked from a calendar. Nobody has to type one in a set format. Weeks start on Sunday, as in Qatar. */
export function DateField({ label, value, onChange, min, max, optional, white, error }: Props) {
  const today = useToday();
  const chosen = validDay(value) ? value : null;
  const [open, setOpen] = useState(false);
  const [years, setYears] = useState(false);
  const start = chosen ?? (max && max < today ? max : today);
  const [shown, setShown] = useState({ y: Number(start.slice(0, 4)), m: Number(start.slice(5, 7)) - 1 });
  const { y, m } = shown;
  const go = (by: number) => { const d = new Date(Date.UTC(y, m + by, 1)); setShown({ y: d.getUTCFullYear(), m: d.getUTCMonth() }); };
  const count = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const before = new Date(Date.UTC(y, m, 1)).getUTCDay();
  const cells = [...Array<null>(before).fill(null), ...Array.from({ length: count }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const rows = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  const off = (day: string) => (!!min && day < min) || (!!max && day > max);
  const firstYear = y - 7;

  const toggle = () => {
    if (!open) setShown({ y: Number(start.slice(0, 4)), m: Number(start.slice(5, 7)) - 1 });
    setYears(false);
    setOpen(!open);
  };
  return (
    <View className="gap-1.5">
      <Text className="text-start font-semibold text-[14px] text-ink-2">{label}</Text>
      <View className={white ? 'bg-white' : 'bg-soft'} style={{ borderRadius: 14, borderWidth: 1.5, borderColor: error ? colors.wine : 'transparent' }}>
        <PressableFeedback
          onPress={toggle} accessibilityRole="button" aria-expanded={open}
          accessibilityLabel={`${label}: ${chosen ? words(chosen, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : 'not chosen'}`}
          className="min-h-[50px] flex-row items-center gap-3 px-4"
        >
          <Text className={`flex-1 text-start font-normal text-[17px] ${chosen ? 'text-ink' : 'text-ink-3'}`}>
            {chosen ? words(chosen, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'Choose a date'}
          </Text>
          <Icon name="today" color={colors.wine} size={20} />
        </PressableFeedback>
        {open && (
          <View className="border-t border-rule px-2 pb-2 pt-1">
            <View className="flex-row items-center justify-between">
              <Arrow back label={years ? 'Earlier years' : 'Month before'} onPress={() => (years ? setShown({ y: y - 12, m }) : go(-1))} off={!!min && !years && iso(y, m, 1) <= min} />
              <PressableFeedback onPress={() => setYears(!years)} accessibilityRole="button" aria-expanded={years} accessibilityLabel={`${words(iso(y, m, 1), { month: 'long', year: 'numeric' })}. Choose a year`} className="min-h-11 flex-row items-center gap-1.5 px-3">
                <Text className="font-bold text-base text-ink">{years ? 'Choose a year' : words(iso(y, m, 1), { month: 'long', year: 'numeric' })}</Text>
                <Icon name={years ? 'up' : 'down'} color={colors.wine} size={16} strokeWidth={2.2} />
              </PressableFeedback>
              <Arrow label={years ? 'Later years' : 'Month after'} onPress={() => (years ? setShown({ y: y + 12, m }) : go(1))} off={!!max && (years ? iso(firstYear + 12, 0, 1) > max : iso(y, m, count) >= max)} />
            </View>
            {years ? (
              <View className="flex-row flex-wrap">
                {Array.from({ length: 12 }, (_, i) => firstYear + i).map((n) => {
                  const no = off(iso(n, 11, 31)) && off(iso(n, 0, 1));
                  return (
                    <PressableFeedback key={n} isDisabled={no} onPress={() => { setShown({ y: n, m }); setYears(false); }} accessibilityRole="button" className={`h-12 w-1/4 items-center justify-center rounded-full ${n === y ? 'bg-wine' : ''} ${no ? 'opacity-30' : ''}`}>
                      <Text className={`font-semibold text-base ${n === y ? 'text-white' : 'text-ink'}`}>{n}</Text>
                    </PressableFeedback>
                  );
                })}
              </View>
            ) : (
              <>
                <View className="flex-row" aria-hidden>
                  {weekdays.map((d) => <Text key={d} className="flex-1 py-1 text-center font-semibold text-xs text-ink-3">{d}</Text>)}
                </View>
                {rows.map((row, r) => (
                  <View key={r} className="flex-row">
                    {row.map((d, c) => {
                      if (!d) return <View key={c} className="h-11 flex-1" />;
                      const day = iso(y, m, d);
                      const on = day === chosen;
                      return (
                        <PressableFeedback
                          key={c} isDisabled={off(day)} onPress={() => { onChange(day); setOpen(false); }}
                          accessibilityRole="button" accessibilityLabel={`${words(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}${on ? ', chosen' : day === today ? ', today' : ''}`}
                          className={`h-11 flex-1 items-center justify-center ${off(day) ? 'opacity-30' : ''}`}
                        >
                          <View className={`size-10 items-center justify-center rounded-full ${on ? 'bg-wine' : day === today ? 'border-[1.5px] border-wine' : ''}`}>
                            <Text className={`font-semibold text-base ${on ? 'text-white' : 'text-ink'}`}>{d}</Text>
                          </View>
                        </PressableFeedback>
                      );
                    })}
                  </View>
                ))}
              </>
            )}
            {optional && chosen && <View className="ps-2"><TextButton label="Clear the date" onPress={() => { onChange(''); setOpen(false); }} /></View>}
          </View>
        )}
      </View>
      {error && <InlineError error={error} />}
    </View>
  );
}

/** "3:30 pm", "3pm", "15:30" and "1530" all mean 15:30. A bare "3:30" could be either, so it isn't guessed. null: can't tell. */
export function readTime(text: string): string | null {
  const t = text.replace(/\u00a0/g, ' ').trim().toLowerCase();
  if (t === '') return '';
  const r = /^(\d{1,2})(?:[:.]?(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/.exec(t);
  if (!r) return null;
  const hour = Number(r[1]), minute = Number(r[2] ?? 0);
  if (minute > 59) return null;
  if (r[3]) return hour < 1 || hour > 12 ? null : `${pad((hour % 12) + (r[3].startsWith('p') ? 12 : 0))}:${pad(minute)}`;
  if (!r[2] || r[1].length < 2 || hour > 23) return null;
  return `${r[1]}:${pad(minute)}`;
}

/** A time, typed the way people write it. Passes on "15:30", or what was typed while it can't be read. */
export function TimeField({ label, value, onChange, white, tried }: {
  label: string; value: string; onChange: (time: string) => void; white?: boolean; /** Save was pressed: say what is wrong now. */ tried?: boolean;
}) {
  const [text, setText] = useState(value ? clock(value) : '');
  const [left, setLeft] = useState(false);
  const read = readTime(text);
  return (
    <TextField
      label={label} value={text} placeholder="3:30 pm" maxLength={10} autoCapitalize="none" autoCorrect={false}
      style={white ? { backgroundColor: colors.white } : undefined}
      onChangeText={(t) => { setLeft(false); setText(t); onChange(readTime(t) ?? t); }}
      onBlur={() => { setLeft(true); if (read) setText(clock(read)); }}
      error={(left || tried) && read === null ? 'Write the time with am or pm, like 3:30 pm.' : null}
    />
  );
}

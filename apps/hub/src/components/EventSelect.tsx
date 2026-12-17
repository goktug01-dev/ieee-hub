import { Anchor, Select, Stack } from '@mantine/core';
import { where } from 'firebase/firestore';
import { useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { useCollection, useDoc } from '../lib/hooks';
import type { HubEvent } from '../lib/opsTypes';
import { useOrg } from '../lib/org';
import { periodKey, pickTerm, termPeriod } from '../lib/periods';
import type { WithId } from '../lib/types';
import { eventChoicesInTerm, eventChoicesOpen } from '../lib/workLists';

/**
 * Etkinlik seçim kutusu. Etkin dönemin etkinliklerini ve süreci kapanmamış olanları okur; seçili etkinlik eski bir
 * dönemden olsa da adıyla görünür. Eski bir etkinlik gerekiyorsa kullanıcı tüm dönemleri isteyerek açar.
 */
export function EventSelect({
  label = 'Etkinlik',
  value,
  onChange,
  unitId = null,
  disabled = false,
}: {
  label?: string;
  value: string | null;
  onChange: (id: string | null, event: WithId<HubEvent> | null) => void;
  /** Verilirse yalnız bu birimin etkinlikleri listelenir. */
  unitId?: string | null;
  disabled?: boolean;
}) {
  const { terms } = useOrg();
  const { orgSettings } = useAuth();
  const [now] = useState(() => Date.now());
  const [allTerms, setAllTerms] = useState(false);
  const term = pickTerm(terms, orgSettings.activeTermId, now);
  const period = termPeriod(term, true, now);
  const scope = unitId ?? 'tum';

  const inTerm = useCollection<HubEvent>(disabled || allTerms ? null : 'events', eventChoicesInTerm(unitId, period), `ev-choice-term-${scope}-${periodKey(period)}`);
  const open = useCollection<HubEvent>(disabled || allTerms ? null : 'events', eventChoicesOpen(unitId), `ev-choice-open-${scope}`);
  const every = useCollection<HubEvent>(!disabled && allTerms ? 'events' : null, unitId ? [where('unitId', '==', unitId)] : [], `ev-choice-all-${scope}`);
  const loading = inTerm.loading || open.loading || every.loading;
  const error = inTerm.error ?? open.error ?? every.error;
  const listed = [...inTerm.data, ...open.data, ...every.data];
  const missing = useDoc<HubEvent>(value && !loading && !listed.some((e) => e.id === value) ? `events/${value}` : null);

  const events = [...new Map([...listed, ...(missing.data?.id === value && missing.data ? [missing.data] : [])].map((e) => [e.id, e])).values()].sort((a, b) =>
    (b.startsAt ?? '9999').localeCompare(a.startsAt ?? '9999'),
  );

  return (
    <Stack gap={4}>
      <Select
        label={label}
        data={events.map((e) => ({ value: e.id, label: `${e.code} · ${e.name}` }))}
        value={value}
        onChange={(id) => onChange(id, events.find((e) => e.id === id) ?? null)}
        nothingFoundMessage={loading ? 'Yükleniyor…' : 'Etkinlik bulunamadı'}
        error={error ? 'Etkinlikler okunamadı.' : undefined}
        searchable
        clearable
        allowDeselect
        disabled={disabled}
      />
      {!disabled && !allTerms && (
        <Anchor component="button" type="button" size="xs" ta="left" onClick={() => setAllTerms(true)}>
          Önceki dönemlerin etkinliklerini de listele
        </Anchor>
      )}
    </Stack>
  );
}

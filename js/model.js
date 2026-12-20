export const newId = () => crypto.randomUUID();
export const today = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

export function collection(name, id = newId()) {
  return { id, name: name.trim() || 'Untitled collection', baselineId: null, originalBaselineId: null };
}

export function recording(fields) {
  const age = fields.age === '' || fields.age == null ? null : Number(fields.age);
  return {
    id: fields.id || newId(),
    collectionId: fields.collectionId,
    name: fields.name?.trim() || 'Untitled recording',
    date: validDate(fields.date) ? fields.date : today(),
    created: fields.created || new Date().toISOString(),
    age: Number.isInteger(age) && age >= 0 && age <= 150 ? age : null,
    context: fields.context?.trim() || '',
    repeat: fields.repeat?.trim() || '',
    sourceId: fields.sourceId || null,
    favorite: Boolean(fields.favorite),
    kind: fields.kind,
    mime: fields.mime,
    filename: fields.filename,
    bytes: fields.bytes,
    duration: Number.isFinite(fields.duration) ? Math.max(0, fields.duration) : 0,
  };
}

export function chronological(items) {
  return [...items].sort((a, b) =>
    a.date.localeCompare(b.date) || a.created.localeCompare(b.created) || a.id.localeCompare(b.id));
}

export function choices(group, items) {
  const ordered = chronological(items.filter(item => item.collectionId === group.id));
  return {
    ordered,
    original: ordered.find(item => item.id === group.originalBaselineId) || ordered[0],
    baseline: ordered.find(item => item.id === group.baselineId) || ordered[0],
    latest: ordered.at(-1),
    previous: ordered.at(-2),
  };
}

export function pair(group, items, previous = false) {
  const options = choices(group, items);
  const first = previous ? options.previous : options.baseline;
  if (!first || !options.latest || options.ordered.length < 2) return [];
  const other = options.latest.id === first.id ? options.previous : options.latest;
  return chronological([first, other]).map(item => item.id);
}

export function dateLabel(value) {
  return new Intl.DateTimeFormat('en', {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC'
  }).format(new Date(value));
}

export function elapsedDates(a, b) {
  const [start, end] = [new Date(a), new Date(b)].sort((x, y) => x - y);
  const days = Math.round((end - start) / 86_400_000);
  if (days < 56) return days === 0 ? 'Same day' : `${days} day${days === 1 ? '' : 's'} apart`;
  let months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12
    + end.getUTCMonth() - start.getUTCMonth();
  const lastDay = new Date(end);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  if (end.getUTCDate() < Math.min(start.getUTCDate(), lastDay.getUTCDate())) months--;
  const years = Math.floor(months / 12);
  const remaining = months % 12;
  return [years && `${years} year${years === 1 ? '' : 's'}`, remaining && `${remaining} month${remaining === 1 ? '' : 's'}`]
    .filter(Boolean).join(' and ') + ' apart';
}

export function clock(seconds, precision = 0) {
  seconds = Number.isFinite(seconds) && seconds >= 0 ? seconds : 0;
  const scale = 10 ** precision;
  seconds = Math.floor(seconds * scale + 0.00001) / scale;
  return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(precision).padStart(precision ? 3 + precision : 2, '0')}`;
}

export function size(bytes) {
  if (!bytes) return '0 B';
  const unit = Math.min(3, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${new Intl.NumberFormat('en', { maximumFractionDigits: unit ? 1 : 0 }).format(bytes / 1024 ** unit)} ${['B', 'KB', 'MB', 'GB'][unit]}`;
}

export function alignment(durations, starts = [0, 0], ends = null) {
  const length = durations.map(value => Number.isFinite(value) ? Math.max(0, value) : 0);
  const anchors = starts.map((value, i) => clamp(Number(value) || 0, 0, length[i]));
  let ratio = 1;
  if (ends) {
    const spans = ends.map((value, i) => clamp(Number(value) || 0, 0, length[i]) - anchors[i]);
    if (spans.every(span => span > 0.04)) ratio = clamp(spans[1] / spans[0], 0.25, 4);
  }
  const rates = [1, ratio];
  const min = Math.max(...anchors.map((anchor, i) => -anchor / rates[i]));
  const max = Math.min(...anchors.map((anchor, i) => (length[i] - anchor) / rates[i]));
  return {
    min, max, rates,
    at: (time, i) => clamp(anchors[i] + clamp(time, min, max) * rates[i], 0, length[i]),
    from: (position, i) => (position - anchors[i]) / rates[i],
  };
}

export function audioSource(mode, time, available = [true, true]) {
  const index = mode === 'past' ? 0 : mode === 'present' ? 1
    : mode === 'alternate' ? Math.floor(Math.max(0, time) / 3) % 2 : -1;
  return available[index] ? index : -1;
}

export function firstSound(peaks, duration) {
  const maximum = peaks.reduce((highest, value) => Math.max(highest, value), 0);
  if (maximum < 0.003) return null;
  const threshold = Math.max(0.003, maximum * 0.11);
  const index = peaks.findIndex((value, i) => value >= threshold && peaks[i + 1] >= threshold);
  return index < 0 ? null : index * duration / peaks.length;
}

const PREFS_KEY = 'alternate-self:preferences:v1';
export const defaults = { countdown: 0, discreet: false, lastBackup: '', volumes: [1, 1] };
export function cleanPreferences(value = {}) {
  value = value || {};
  return {
    countdown: [0, 3, 5].includes(value.countdown) ? value.countdown : 0,
    discreet: value.discreet === true,
    lastBackup: typeof value.lastBackup === 'string' && Number.isFinite(Date.parse(value.lastBackup)) ? value.lastBackup : '',
    volumes: Array.isArray(value.volumes) && value.volumes.length === 2
      ? value.volumes.map(volume => clamp(Number(volume) || 0, 0, 1)) : [1, 1],
  };
}

export function preferences(storage) {
  try { return cleanPreferences(JSON.parse((storage ?? globalThis.localStorage).getItem(PREFS_KEY))); }
  catch { return cleanPreferences(); }
}

export function writePreferences(value, storage) {
  try { (storage ?? globalThis.localStorage).setItem(PREFS_KEY, JSON.stringify(cleanPreferences(value))); }
  catch { /* The library works when preference storage is unavailable. */ }
}

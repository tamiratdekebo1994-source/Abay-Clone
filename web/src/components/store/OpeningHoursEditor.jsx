import React from 'react';

const DAYS = [
  ['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'],
  ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday'],
];

export const DEFAULT_HOURS = Object.fromEntries(DAYS.map(([key]) => [key, { closed: false, open: '08:00', close: '21:00' }]));

// Weekly opening hours, in Addis Ababa time. Customers can't order while the store is closed.
export default function OpeningHoursEditor({ value, onChange }) {
  const hours = value || DEFAULT_HOURS;
  const update = (day, patch) => onChange({ ...hours, [day]: { ...hours[day], ...patch } });

  return (
    <div className="space-y-2">
      <label className="block text-sm font-medium text-gray-700">Opening hours (Addis Ababa time)</label>
      {DAYS.map(([key, label]) => {
        const day = hours[key];
        return (
          <div key={key} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="w-24">{label}</span>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={!!day.closed} onChange={(e) => update(key, { closed: e.target.checked })} />
              Closed
            </label>
            {!day.closed && (
              <>
                <input type="time" className="input py-1 w-28" value={day.open} onChange={(e) => update(key, { open: e.target.value })} />
                <span>to</span>
                <input type="time" className="input py-1 w-28" value={day.close} onChange={(e) => update(key, { close: e.target.value })} />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

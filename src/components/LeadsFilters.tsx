'use client';

import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { useState, useTransition } from 'react';
import { LEAD_STATUSES } from '@/lib/types';

export default function LeadsFilters({
  teamGroups,
  otherCoaches,
  isAdmin,
}: {
  teamGroups: { team: string; coaches: string[] }[];
  otherCoaches: string[];
  isAdmin: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const [search, setSearch] = useState(searchParams.get('q') ?? '');

  function update(key: string, value: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(key, value);
    else params.delete(key);
    startTransition(() => router.push(`${pathname}?${params.toString()}`));
  }

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    update('q', search);
  }

  function resetFilters() {
    setSearch('');
    startTransition(() => router.push(pathname));
  }

  const hasActiveFilters = Array.from(searchParams.keys()).some((k) => k !== 'month');

  return (
    <div className="card mb-4 space-y-3">
      <form onSubmit={submitSearch} className="flex gap-2 items-center">
        <input
          className="input"
          placeholder="Search by patient name, mobile number, or payment ID…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button type="submit" className="btn-secondary shrink-0">
          Search
        </button>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={resetFilters}
            className="text-xs text-slate-500 font-medium shrink-0 underline"
          >
            Reset filters
          </button>
        )}
        {isPending && (
          <span className="h-4 w-4 rounded-full border-2 border-slate-200 border-t-brand-700 animate-spin shrink-0" />
        )}
      </form>

      {/* key forces these uncontrolled selects to remount (and pick up their
          defaultValue again) whenever the URL's filters change — including a
          Reset, which otherwise would clear the URL but leave old selections
          visually stuck in the dropdowns. */}
      <div key={searchParams.toString()} className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {isAdmin && (
          <select
            multiple
            className="input h-24"
            title="Ctrl/Cmd-click to select more than one coach or team"
            defaultValue={searchParams.get('coaches')?.split(',').filter(Boolean) ?? []}
            onChange={(e) =>
              update(
                'coaches',
                Array.from(e.target.selectedOptions)
                  .map((o) => o.value)
                  .join(',')
              )
            }
          >
            <option value="unassigned">Unassigned</option>
            {teamGroups.map((g) => (
              <option key={`team:${g.team}`} value={`team:${g.team}`}>
                Team: {g.team} (all)
              </option>
            ))}
            {teamGroups.map((g) => (
              <optgroup key={g.team} label={g.team}>
                {g.coaches.map((name) => (
                  <option key={name} value={`coach:${name}`}>
                    {name}
                  </option>
                ))}
              </optgroup>
            ))}
            {otherCoaches.length > 0 && (
              <optgroup label="Other">
                {otherCoaches.map((name) => (
                  <option key={name} value={`coach:${name}`}>
                    {name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        )}

        <select
          className="input"
          defaultValue={searchParams.get('status') ?? ''}
          onChange={(e) => update('status', e.target.value)}
        >
          <option value="">All Statuses</option>
          {LEAD_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <select
          className="input"
          defaultValue={searchParams.get('lead_type') ?? ''}
          onChange={(e) => update('lead_type', e.target.value)}
        >
          <option value="">All Lead Types</option>
          <option value="Active">Active</option>
          <option value="Inactive">Inactive</option>
          <option value="Nutra Order">Nutra Order</option>
          <option value="Blank">Blank</option>
        </select>

        <select
          className="input"
          defaultValue={searchParams.get('payment') ?? ''}
          onChange={(e) => update('payment', e.target.value)}
        >
          <option value="">All Payment Statuses</option>
          <option value="Pending">Payment Pending</option>
          <option value="Paid_unverified">Paid — Pending Verification</option>
          <option value="Paid_verified">Paid — Verified</option>
          <option value="Paid_rejected">Paid — Rejected</option>
        </select>

        <select
          className="input"
          title="Find leads with few call attempts so far, to monitor them"
          defaultValue={searchParams.get('attempts_max') ?? ''}
          onChange={(e) => update('attempts_max', e.target.value)}
        >
          <option value="">Any Attempt Count</option>
          <option value="0">0 attempts</option>
          <option value="1">1 or fewer</option>
          <option value="2">2 or fewer</option>
          <option value="3">3 or fewer</option>
        </select>

        <div className="col-span-2">
          <label className="block text-xs font-medium text-slate-500 mb-1">Plan Expiry Date</label>
          <div className="flex gap-1 items-center">
            <input
              type="date"
              className="input"
              title="Expiry from"
              defaultValue={searchParams.get('expiry_from') ?? ''}
              onChange={(e) => update('expiry_from', e.target.value)}
            />
            <span className="text-xs text-slate-400">to</span>
            <input
              type="date"
              className="input"
              title="Expiry to"
              defaultValue={searchParams.get('expiry_to') ?? ''}
              onChange={(e) => update('expiry_to', e.target.value)}
            />
          </div>
        </div>

        <div className="col-span-2">
          <label className="block text-xs font-medium text-slate-500 mb-1">Next Follow-up Date</label>
          <div className="flex gap-1 items-center">
            <input
              type="date"
              className="input"
              title="Follow-up from"
              defaultValue={searchParams.get('followup_from') ?? ''}
              onChange={(e) => update('followup_from', e.target.value)}
            />
            <span className="text-xs text-slate-400">to</span>
            <input
              type="date"
              className="input"
              title="Follow-up to"
              defaultValue={searchParams.get('followup_to') ?? ''}
              onChange={(e) => update('followup_to', e.target.value)}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

'use client';

import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { LEAD_STATUSES } from '@/lib/types';

// A closed-by-default dropdown with checkboxes, so picking several coaches
// (or a whole team at once) doesn't need Ctrl/Cmd-click the way a plain
// HTML multi-select does — one click opens it, one click per item ticks it,
// and clicking outside closes it again.
function CoachMultiSelect({
  teamGroups,
  otherCoaches,
  selected,
  onChange,
}: {
  teamGroups: { team: string; coaches: string[] }[];
  otherCoaches: string[];
  selected: string[];
  onChange: (tokens: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  function toggle(token: string) {
    onChange(selected.includes(token) ? selected.filter((t) => t !== token) : [...selected, token]);
  }

  const label =
    selected.length === 0
      ? 'All Coaches'
      : selected.length === 1
      ? selected[0].replace(/^coach:/, '').replace(/^team:/, 'Team: ')
      : `${selected.length} selected`;

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        className="input text-left flex items-center justify-between"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="truncate">{label}</span>
        <span className="text-slate-400 text-xs ml-1">▾</span>
      </button>
      {open && (
        <div className="absolute z-10 mt-1 w-64 max-h-72 overflow-y-auto rounded-md border border-slate-200 bg-white shadow-lg p-2 space-y-1">
          <label className="flex items-center gap-2 text-sm px-1 py-0.5 rounded hover:bg-slate-50">
            <input
              type="checkbox"
              checked={selected.includes('unassigned')}
              onChange={() => toggle('unassigned')}
            />
            Unassigned
          </label>
          {teamGroups.map((g) => (
            <div key={g.team} className="pt-1">
              <label className="flex items-center gap-2 text-sm px-1 py-0.5 rounded hover:bg-slate-50 font-medium">
                <input
                  type="checkbox"
                  checked={selected.includes(`team:${g.team}`)}
                  onChange={() => toggle(`team:${g.team}`)}
                />
                Team: {g.team} (all)
              </label>
              {g.coaches.map((name) => (
                <label
                  key={name}
                  className="flex items-center gap-2 text-sm pl-6 pr-1 py-0.5 rounded hover:bg-slate-50 text-slate-600"
                >
                  <input
                    type="checkbox"
                    checked={selected.includes(`coach:${name}`)}
                    onChange={() => toggle(`coach:${name}`)}
                  />
                  {name}
                </label>
              ))}
            </div>
          ))}
          {otherCoaches.length > 0 && (
            <div className="pt-1">
              <p className="text-xs font-medium text-slate-400 px-1">Other</p>
              {otherCoaches.map((name) => (
                <label
                  key={name}
                  className="flex items-center gap-2 text-sm px-1 py-0.5 rounded hover:bg-slate-50 text-slate-600"
                >
                  <input
                    type="checkbox"
                    checked={selected.includes(`coach:${name}`)}
                    onChange={() => toggle(`coach:${name}`)}
                  />
                  {name}
                </label>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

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
          <CoachMultiSelect
            teamGroups={teamGroups}
            otherCoaches={otherCoaches}
            selected={searchParams.get('coaches')?.split(',').filter(Boolean) ?? []}
            onChange={(tokens) => update('coaches', tokens.join(','))}
          />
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

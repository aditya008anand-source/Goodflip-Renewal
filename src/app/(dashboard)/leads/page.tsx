import Link from 'next/link';
import { getCurrentUser } from '@/lib/auth';
import { createServerSupabase } from '@/lib/supabase/server';
import { currentMonthCohort } from '@/lib/months';
import MonthTabs from '@/components/MonthTabs';
import LeadsFilters from '@/components/LeadsFilters';
import ExportCsvButton from '@/components/ExportCsvButton';
import { StatusBadge } from '@/components/StatusBadge';
import { format } from 'date-fns';

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Record<string, string | undefined>;
}) {
  const user = await getCurrentUser();
  const supabase = createServerSupabase();

  const { data: monthRows } = await supabase
    .from('leads')
    .select('month_cohort')
    .eq('active', true)
    .order('month_cohort', { ascending: false });
  const availableMonths = Array.from(new Set((monthRows ?? []).map((r) => r.month_cohort)));
  if (availableMonths.length === 0) availableMonths.push(currentMonthCohort());
  // Default to the actual current month, not just whichever month has the
  // latest data (e.g. next month's leads already synced in ahead of time)
  // — a coach/admin opening the dashboard should land on "now" unless they
  // explicitly pick a different tab.
  const defaultMonth = availableMonths.includes(currentMonthCohort())
    ? currentMonthCohort()
    : availableMonths[0];
  const activeMonth = searchParams.month ?? defaultMonth;

  // Coach list is the sheet's own "Renewal Coach" names, not the list of
  // who has been invited/has a login — a coach with leads in the sheet but
  // no portal account yet still needs to show up here. clinical_discipline
  // is also pulled here so each coach can be grouped under their team
  // (Nutritionist / Physiotherapist / Psychologist) in the filter below —
  // a coach's team is simply whichever discipline shows up most often
  // across their own leads (a couple of stray rows from a one-off
  // cross-team case don't change their team).
  const { data: coachDisciplineRows } = await supabase
    .from('leads')
    .select('source_coach_name, clinical_discipline')
    .not('source_coach_name', 'is', null);
  const coachNames = Array.from(
    new Set((coachDisciplineRows ?? []).map((r) => r.source_coach_name as string))
  ).sort();

  const KNOWN_TEAMS = ['Nutritionist', 'Physiotherapist', 'Psychologist'] as const;
  const disciplineCountsByCoach = new Map<string, Map<string, number>>();
  for (const row of coachDisciplineRows ?? []) {
    const name = row.source_coach_name as string;
    const discipline = row.clinical_discipline as string | null;
    if (!discipline) continue;
    if (!disciplineCountsByCoach.has(name)) disciplineCountsByCoach.set(name, new Map());
    const counts = disciplineCountsByCoach.get(name)!;
    counts.set(discipline, (counts.get(discipline) ?? 0) + 1);
  }
  const teamByCoach = new Map<string, string>();
  for (const [name, counts] of disciplineCountsByCoach) {
    const [topDiscipline] = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0];
    if ((KNOWN_TEAMS as readonly string[]).includes(topDiscipline)) {
      teamByCoach.set(name, topDiscipline);
    }
  }
  const teamGroups = KNOWN_TEAMS.map((team) => ({
    team,
    coaches: coachNames.filter((name) => teamByCoach.get(name) === team),
  })).filter((g) => g.coaches.length > 0);
  const otherCoaches = coachNames.filter((name) => !teamByCoach.has(name));

  let query = supabase
    .from('lead_overview')
    .select('*')
    .eq('month_cohort', activeMonth)
    .eq('active', true);

  // `coaches` holds one or more tokens: `coach:<name>`, `team:<Team>`, or
  // `unassigned` — picking a team is just shorthand for picking every coach
  // already grouped under it above, so the actual filter is still a plain
  // list of coach names (plus optionally "no coach assigned").
  const selectedTokens = searchParams.coaches ? searchParams.coaches.split(',').filter(Boolean) : [];
  if (selectedTokens.length > 0) {
    const wantsUnassigned = selectedTokens.includes('unassigned');
    const selectedNames = new Set<string>();
    for (const token of selectedTokens) {
      if (token.startsWith('team:')) {
        const team = token.slice('team:'.length);
        for (const name of coachNames) {
          if (teamByCoach.get(name) === team) selectedNames.add(name);
        }
      } else if (token.startsWith('coach:')) {
        selectedNames.add(token.slice('coach:'.length));
      }
    }
    if (wantsUnassigned && selectedNames.size > 0) {
      const namesList = Array.from(selectedNames).map((n) => `"${n.replace(/"/g, '\\"')}"`).join(',');
      query = query.or(`source_coach_name.is.null,source_coach_name.in.(${namesList})`);
    } else if (wantsUnassigned) {
      query = query.is('source_coach_name', null);
    } else if (selectedNames.size > 0) {
      query = query.in('source_coach_name', Array.from(selectedNames));
    }
  }
  // `status`, `lead_type` and `payment` each hold one or more comma-separated
  // tokens now (the filter UI lets several be ticked together), so every one
  // of these is an `.in()`/`.or()` match rather than a single `.eq()`.
  const statusTokens = searchParams.status ? searchParams.status.split(',').filter(Boolean) : [];
  if (statusTokens.length > 0) query = query.in('status', statusTokens);

  // Replaces the old "Priority" filter (High/Medium/Low — a field nobody
  // actually used) with the sheet's own Column I lead type instead.
  const leadTypeTokens = searchParams.lead_type ? searchParams.lead_type.split(',').filter(Boolean) : [];
  if (leadTypeTokens.length > 0) {
    const wantsBlank = leadTypeTokens.includes('Blank');
    const namedTypes = leadTypeTokens.filter((t) => t !== 'Blank');
    if (wantsBlank && namedTypes.length > 0) {
      const namesList = namedTypes.map((t) => `"${t.replace(/"/g, '\"')}"`).join(',');
      query = query.or(`lead_master_status.is.null,lead_master_status.in.(${namesList})`);
    } else if (wantsBlank) {
      query = query.is('lead_master_status', null);
    } else {
      query = query.in('lead_master_status', namedTypes);
    }
  }

  const paymentTokens = searchParams.payment ? searchParams.payment.split(',').filter(Boolean) : [];
  if (paymentTokens.length > 0) {
    const paymentClause: Record<string, string> = {
      Pending: 'latest_payment_status.eq.Pending',
      Paid_unverified: 'and(latest_payment_status.eq.Paid,latest_verification_status.eq.pending)',
      Paid_verified: 'and(latest_payment_status.eq.Paid,latest_verification_status.eq.verified)',
      Paid_rejected: 'and(latest_payment_status.eq.Paid,latest_verification_status.eq.rejected)',
    };
    const orClauses = paymentTokens.map((t) => paymentClause[t]).filter(Boolean);
    if (orClauses.length > 0) query = query.or(orClauses.join(','));
  }

  // Attempts filter is now an exact count (0/1/2/3/4/5), plus a "More than 5"
  // bucket — against the view's own attempt count, which is already
  // coalesced to 0 (never null), so a plain eq works for "0" too.
  if (searchParams.attempts_max === 'gt5') {
    query = query.gt('total_attempts', 5);
  } else if (searchParams.attempts_max) {
    const n = Number(searchParams.attempts_max);
    if (!Number.isNaN(n)) query = query.eq('total_attempts', n);
  }
  if (searchParams.expiry_from) query = query.gte('plan_expiry_date', searchParams.expiry_from);
  if (searchParams.expiry_to) query = query.lte('plan_expiry_date', searchParams.expiry_to);
  if (searchParams.followup_from) query = query.gte('next_followup_date', searchParams.followup_from);
  if (searchParams.followup_to) query = query.lte('next_followup_date', searchParams.followup_to);
  if (searchParams.q) {
    const q = searchParams.q;
    query = query.or(
      `patient_name.ilike.%${q}%,mobile_number.ilike.%${q}%`
    );
  }

  const { data: leads, error } = await query.order('plan_expiry_date', { ascending: true });

  return (
    <div>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 mb-1">Renewal Leads</h1>
          <p className="text-sm text-slate-500 mb-4">
            {user.role === 'admin' ? 'All coaches' : 'Your assigned leads'} ·{' '}
            {(leads ?? []).length} {(leads ?? []).length === 1 ? 'lead' : 'leads'}
          </p>
        </div>
        <ExportCsvButton activeMonth={activeMonth} />
      </div>

      <MonthTabs availableMonths={availableMonths} activeMonth={activeMonth} />

      <LeadsFilters teamGroups={teamGroups} otherCoaches={otherCoaches} isAdmin={user.role === 'admin'} />

      <div className="card overflow-x-auto">
        {error && <p className="text-sm text-red-600 mb-2">{error.message}</p>}
        <table className="table-base">
          <thead>
            <tr>
              <th>Patient Name</th>
              <th>Mobile Number</th>
              {user.role === 'admin' && <th>Coach</th>}
              <th>Programme</th>
              <th>Plan Expiry</th>
              <th>Days to Expiry</th>
              <th>Lead Type</th>
              <th>Lead Status</th>
              <th>Last Attempt</th>
              <th>Attempts</th>
              <th>Next Follow-up</th>
              <th>Payment</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {(leads ?? []).map((lead) => (
              <tr key={lead.id} className="hover:bg-slate-50">
                <td className="font-medium text-slate-800">{lead.patient_name}</td>
                <td>{lead.mobile_number}</td>
                {user.role === 'admin' && <td>{lead.source_coach_name ?? '—'}</td>}
                <td className="text-slate-600">{lead.programme ?? '—'}</td>
                <td>
                  {lead.plan_expiry_date ? format(new Date(lead.plan_expiry_date), 'dd MMM yyyy') : '—'}
                </td>
                <td
                  className={
                    lead.days_to_expiry !== null && lead.days_to_expiry <= 7
                      ? 'text-red-600 font-medium'
                      : ''
                  }
                >
                  {lead.days_to_expiry ?? '—'}
                </td>
                <td className="text-slate-600">{lead.lead_master_status ?? '—'}</td>
                <td>
                  <StatusBadge status={lead.status} />
                </td>
                <td>
                  {lead.last_attempt_date ? format(new Date(lead.last_attempt_date), 'dd MMM') : '—'}
                </td>
                <td>{lead.total_attempts}</td>
                <td>
                  {lead.next_followup_date
                    ? format(new Date(lead.next_followup_date), 'dd MMM')
                    : '—'}
                </td>
                <td>
                  {lead.latest_payment_status}
                  {lead.latest_payment_status === 'Paid' && lead.latest_verification_status && (
                    <span className="text-xs text-slate-400"> ({lead.latest_verification_status})</span>
                  )}
                  {lead.payment_summary && (
                    <p className="text-xs text-slate-400 whitespace-nowrap">{lead.payment_summary}</p>
                  )}
                </td>
                <td>
                  <Link href={`/leads/${lead.id}`} className="text-brand-700 font-medium text-xs">
                    View Details
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {(leads ?? []).length === 0 && (
          <p className="text-sm text-slate-400 py-6 text-center">No leads match these filters.</p>
        )}
      </div>
    </div>
  );
}

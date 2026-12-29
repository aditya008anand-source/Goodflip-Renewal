import { Fragment } from 'react';
import { getCurrentUser } from '@/lib/auth';
import { createServerSupabase } from '@/lib/supabase/server';
import { currentMonthCohort } from '@/lib/months';
import MonthTabs from '@/components/MonthTabs';
import StatCard from '@/components/StatCard';
import BreakdownStatCard, { type BreakdownRow } from '@/components/BreakdownStatCard';
import ExportCoachReportButton from '@/components/forms/ExportCoachReportButton';
import { findApplicableRule, calculateIncentive, findApplicableTiers, calculateTargetTierIncentive } from '@/lib/incentive';

export default async function RevenuePage({
  searchParams,
}: {
  searchParams: { month?: string; coach?: string; programme?: string };
}) {
  // Open to every signed-in user, not just admins — a coach sees this
  // page scoped to just their own leads/payments via RLS (same pattern as
  // the Overview page), so they can see and export their own report.
  await getCurrentUser();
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

  let leadsQuery = supabase
    .from('leads')
    .select('*')
    .eq('month_cohort', activeMonth)
    .eq('active', true);
  if (searchParams.coach) leadsQuery = leadsQuery.eq('source_coach_name', searchParams.coach);
  if (searchParams.programme) leadsQuery = leadsQuery.eq('programme', searchParams.programme);
  const { data: leads } = await leadsQuery;
  const allLeads = leads ?? [];

  // Coach identity here is the sheet's own "Renewal Coach" name, not the
  // list of invited/logged-in accounts — a coach with leads this month but
  // no portal account yet still gets a row.
  const coachNames = Array.from(
    new Set(allLeads.map((l: any) => l.source_coach_name).filter((n: string | null): n is string => !!n))
  ).sort();

  const { data: allPayments } = await supabase
    .from('payments')
    .select('*, payment_categories(name, kind)')
    .eq('status', 'Paid')
    .in('lead_id', allLeads.map((l) => l.id).length ? allLeads.map((l) => l.id) : ['00000000-0000-0000-0000-000000000000']);

  // Revenue and incentive only ever count VERIFIED payments — a payment a
  // coach just recorded sits in "pending" until someone with Verify Access
  // confirms it, so it can't inflate these numbers until then.
  const payments = (allPayments ?? []).filter((p: any) => p.verification_status === 'verified');
  const pendingVerificationCount = (allPayments ?? []).filter(
    (p: any) => p.verification_status === 'pending'
  ).length;
  // "Renewed" means a VERIFIED payment exists — a pending payment can still
  // be rejected on verification, so it doesn't count as a renewal anywhere
  // on this page until then (same rule revenue already followed; renewal
  // count and conversion % now follow it too).
  const verifiedLeadIds = new Set(payments.map((p: any) => p.lead_id));

  const { data: incentiveRules } = await supabase.from('incentive_settings').select('*');
  const { data: allCategories } = await supabase.from('payment_categories').select('*');
  const { data: targetTiers } = await supabase.from('incentive_target_tiers').select('*');

  // A category is either "simple_percentage" (the existing incentive_settings
  // rule, by % or fixed amount) or "target_tiered" (e.g. Careplan) — those
  // never use incentive_settings at all; their rate depends on each coach's
  // own lead-conversion % this month (computed per coach below).
  const targetTieredCategoryIds = new Set(
    (allCategories ?? []).filter((c) => c.incentive_mode === 'target_tiered').map((c) => c.id)
  );

  // Group target-tiered categories by target_group — categories sharing a
  // group (e.g. Careplan's 3 team variants) are pooled into one achievement
  // figure; a category with no target_group is its own group of one, label
  // = its own name, same as before this change.
  type TargetGroup = { label: string; categories: any[] };
  const targetTieredGroupMap = new Map<string, TargetGroup>();
  for (const c of (allCategories ?? []).filter((c: any) => c.incentive_mode === 'target_tiered')) {
    const key = (c as any).target_group ?? c.id;
    // A grouped label is the group key itself, title-cased (e.g.
    // 'careplan' -> 'Careplan') — deterministic regardless of which
    // category in the group the database happens to return first. An
    // ungrouped category (no target_group) just keeps its own name.
    const label = (c as any).target_group
      ? (c as any).target_group.replace(/\b\w/g, (ch: string) => ch.toUpperCase())
      : c.name;
    if (!targetTieredGroupMap.has(key)) targetTieredGroupMap.set(key, { label, categories: [] });
    targetTieredGroupMap.get(key)!.categories.push(c);
  }
  const targetTieredGroups: TargetGroup[] = Array.from(targetTieredGroupMap.values());

  const totalAssigned = allLeads.length;
  const totalRenewals = allLeads.filter((l) => verifiedLeadIds.has(l.id)).length;
  const totalRevenue = (payments ?? []).reduce((sum, p) => sum + Number(p.amount ?? 0), 0);
  const pendingPayments = allLeads.filter((l) => l.payment_status === 'Pending').length;
  const lostLeads = allLeads.filter((l) => ['Lost', 'Not Interested', 'Not Reachable'].includes(l.status)).length;
  const conversionRate = totalAssigned ? ((totalRenewals / totalAssigned) * 100).toFixed(1) : '0.0';

  // Renewed / Revenue broken into Careplan (its 3 team variants, pooled) vs
  // everything else — same split shown on the Overview page. Both the count
  // and the ₹ amount only ever use VERIFIED payments (`payments`) now — a
  // pending payment could still be rejected, so it doesn't count as a
  // renewal until verified.
  const careplanCategories = (allCategories ?? []).filter((c: any) => targetTieredCategoryIds.has(c.id));
  const renewedLeadsThisMonth = allLeads.filter((l) => verifiedLeadIds.has(l.id));
  const careplanRenewedLeadIds = new Set(
    payments
      .filter((p: any) => p.category_id && targetTieredCategoryIds.has(p.category_id))
      .map((p: any) => p.lead_id)
  );
  const careplanRenewedCount = renewedLeadsThisMonth.filter((l) => careplanRenewedLeadIds.has(l.id)).length;
  const careplanRenewedSubCounts = careplanCategories
    .map((c: any) => ({
      label: c.name,
      count: renewedLeadsThisMonth.filter((l) =>
        payments.some((p: any) => p.lead_id === l.id && p.category_id === c.id)
      ).length,
    }))
    .filter((c) => c.count > 0);

  const renewedBreakdown: BreakdownRow[] = [
    { label: 'Careplan', value: String(careplanRenewedCount), emphasize: true },
    // Only show the 3-way Careplan split when 2+ of its team variants
    // actually have a renewal this month — with just one active, the
    // sub-row would just repeat the "Careplan" line above it.
    ...(careplanRenewedSubCounts.length > 1
      ? careplanRenewedSubCounts.map((c) => ({ label: c.label, value: String(c.count), indent: true }))
      : []),
  ];

  const careplanRevenueTotal = payments
    .filter((p: any) => p.category_id && targetTieredCategoryIds.has(p.category_id))
    .reduce((sum: number, p: any) => sum + Number(p.amount ?? 0), 0);
  const careplanRevenueSubRows = careplanCategories
    .map((c: any) => ({
      label: c.name,
      amount: payments
        .filter((p: any) => p.category_id === c.id)
        .reduce((sum: number, p: any) => sum + Number(p.amount ?? 0), 0),
    }))
    .filter((c) => c.amount > 0);
  // Same rule as Renewed above: only break Careplan Revenue down by its 3
  // team variants when 2+ of them have verified revenue this month.
  const careplanRevenueBreakdown: BreakdownRow[] =
    careplanRevenueSubRows.length > 1
      ? careplanRevenueSubRows.map((c) => ({ label: c.label, value: `₹${c.amount.toLocaleString('en-IN')}` }))
      : [];

  // For the Coach-wise Detailed Report below: the 4 simple_percentage
  // categories get their own revenue/incentive columns, looked up by name
  // rather than a hardcoded id (so this keeps working if a category is ever
  // recreated with a new id).
  const categoryIdByName = (categoryName: string) =>
    (allCategories ?? []).find((c: any) => c.name === categoryName)?.id ?? null;
  const nutraCategoryId = categoryIdByName('Nutra');
  const cgmCategoryId = categoryIdByName('CGM');
  const bcaCategoryId = categoryIdByName('BCA');
  const medicineCategoryId = categoryIdByName('Medicine');

  // "Target count" is the lowest-rung threshold on the Careplan ladder for
  // this month — the same for every coach (the ladder isn't per-coach),
  // shown so the report reads standalone without also opening Settings.
  let careplanTargetCount = '—';
  {
    let ladder: NonNullable<typeof targetTiers> = [];
    for (const cat of careplanCategories) {
      ladder = findApplicableTiers(targetTiers ?? [], cat.id, activeMonth);
      if (ladder.length > 0) break;
    }
    if (ladder.length > 0) {
      const lowestTier = ladder.reduce((min, t) => (t.min_value < min.min_value ? t : min), ladder[0]);
      careplanTargetCount =
        lowestTier.target_type === 'count' ? String(lowestTier.min_value) : `${lowestTier.min_value}%`;
    }
  }

  const coachRows = coachNames.map((name) => {
    const theirLeads = allLeads.filter((l: any) => l.source_coach_name === name);
    // Renewals, conversion %, and the Careplan target-tier achieved count
    // are counted against only this coach's Active-status leads this month
    // (sheet Column I) — an Inactive/Nutra Order lead's payment never
    // inflates those, even though "Total Leads" above still shows everyone
    // assigned.
    const activeLeadsCount = theirLeads.filter((l) => l.lead_master_status === 'Active').length;
    const theirActiveLeads = theirLeads.filter((l) => l.lead_master_status === 'Active');

    // Revenue/incentive, however, is counted across ALL of this coach's
    // leads this month, not just Active-status ones — a lead with a blank
    // (or Inactive/Nutra Order) Column I value can still carry a perfectly
    // real verified Nutra/CGM/BCA/Medicine sale, and that revenue was
    // silently disappearing from this report (and from the coach's overall
    // Revenue/Incentive totals) when it got filtered down to Active-only.
    const theirPayments = (payments ?? []).filter((p) =>
      theirLeads.some((l) => l.id === p.lead_id)
    );
    // The Careplan target-tier ladder below is the one calculation that
    // DOES stay Active-only — its % is "converted ÷ Active leads", so its
    // payments must come from the same Active-only set as that denominator.
    const theirActivePayments = theirPayments.filter((p) =>
      theirActiveLeads.some((l) => l.id === p.lead_id)
    );
    const revenue = theirPayments.reduce((sum, p) => sum + Number(p.amount ?? 0), 0);
    const renewals = theirActiveLeads.filter((l) => verifiedLeadIds.has(l.id)).length;

    let incentiveTotal = 0;
    for (const p of theirPayments) {
      // Target-tiered categories (e.g. Careplan) never use the simple
      // %/fixed incentive_settings rule — they're handled separately below.
      if (p.category_id && targetTieredCategoryIds.has(p.category_id)) continue;
      // The rule lookup is keyed on the active MONTH TAB, not the payment's
      // own date — everything on this page is already scoped to one month,
      // so changing a month's rule later never touches another month.
      const rule = findApplicableRule(incentiveRules ?? [], p.category_id ?? null, activeMonth);
      incentiveTotal += calculateIncentive(rule, Number(p.amount ?? 0)).amount;
    }

    // Target-tiered breakdown: achieved value is either a % (this coach's
    // verified payments in this GROUP of categories ÷ their own "Active"
    // sheet Column I leads this month) or a flat count, depending on how
    // the ladder for this group+month was set up. A % ladder with 0 Active
    // leads is left out entirely — there's nothing meaningful to show (and
    // nothing to divide by); a Count ladder has no such dependency.
    //
    // Categories sharing the same target_group (e.g. Careplan's 3 team
    // variants) are pooled here — a coach's achievement is based on ALL of
    // that group's payments combined, no matter which exact category a
    // payment got tagged with. A category with no target_group is its own
    // group of one, same as before.
    // Achievement % for a percentage-type ladder is measured against this
    // coach's raw Active-leads count (20% of Active = baseline tier,
    // 30% = next, 40% = top) — NOT the rounded Target headcount. The
    // rounded Target is still shown separately as a friendly reference
    // number for the coach, but it never feeds into the tier/incentive math.
    const coachTargetCount = Math.round(activeLeadsCount * 0.2);
    const targetBreakdown: {
      category: string;
      target: number;
      converted: number;
      targetType: 'percentage' | 'count';
      achievedValue: number;
      rate: number;
      revenue: number;
      incentive: number;
    }[] = [];
    for (const group of targetTieredGroups) {
      const groupCategoryIds = group.categories.map((c) => c.id);
      // Only one category in the group needs an actual ladder configured
      // (the others can be left blank) — use whichever one has rows.
      let ladder: NonNullable<typeof targetTiers> = [];
      for (const cat of group.categories) {
        ladder = findApplicableTiers(targetTiers ?? [], cat.id, activeMonth);
        if (ladder.length > 0) break;
      }
      const targetType = ladder[0]?.target_type ?? 'percentage';
      if (targetType === 'percentage' && activeLeadsCount === 0) continue;

      const catPayments = theirActivePayments.filter((p) => groupCategoryIds.includes(p.category_id));
      const catRevenue = catPayments.reduce((sum, p) => sum + Number(p.amount ?? 0), 0);
      const achievedValue =
        targetType === 'count' ? catPayments.length : (catPayments.length / activeLeadsCount) * 100;
      // Tier qualification itself compares raw converted COUNTS, not the
      // decimal percentage above (that's kept only for display). Each
      // percentage-type tier's threshold (20/30/40) is converted into its
      // own rounded headcount of this coach's Active leads — e.g. 20% of
      // 17 -> round(3.4) = 3 conversions needed, 30% -> round(5.1) = 5,
      // 40% -> round(6.8) = 7 — the same rounding rule used for the
      // displayed Target. That way, hitting the Target count always reads
      // as reaching the lowest tier, with no decimal-rounding mismatch. A
      // count-type ladder already compares raw counts, so it's untouched.
      const tierLadder =
        targetType === 'percentage'
          ? ladder.map((t) => ({ ...t, min_value: Math.round((activeLeadsCount * t.min_value) / 100) }))
          : ladder;
      const tierCheckValue = targetType === 'percentage' ? catPayments.length : achievedValue;
      const tierResult = calculateTargetTierIncentive(tierLadder, tierCheckValue, catRevenue);
      incentiveTotal += tierResult.amount;
      targetBreakdown.push({
        category: group.label,
        target: coachTargetCount,
        converted: catPayments.length,
        targetType,
        achievedValue,
        rate: tierResult.rate,
        revenue: catRevenue,
        incentive: tierResult.amount,
      });
    }

    // Per-category revenue/incentive for the 4 simple_percentage categories
    // — same per-payment rule lookup as the incentiveTotal loop above, so
    // these 4 always add up to the matching slice of incentiveTotal.
    const revenueIncentiveFor = (categoryId: string | null) => {
      if (!categoryId) return { revenue: 0, incentive: 0 };
      let catRevenue = 0;
      let catIncentive = 0;
      for (const p of theirPayments) {
        if (p.category_id !== categoryId) continue;
        const amount = Number(p.amount ?? 0);
        catRevenue += amount;
        const rule = findApplicableRule(incentiveRules ?? [], categoryId, activeMonth);
        catIncentive += calculateIncentive(rule, amount).amount;
      }
      return { revenue: catRevenue, incentive: catIncentive };
    };
    const nutra = revenueIncentiveFor(nutraCategoryId);
    const cgm = revenueIncentiveFor(cgmCategoryId);
    const bca = revenueIncentiveFor(bcaCategoryId);
    const medicine = revenueIncentiveFor(medicineCategoryId);

    const careplanRow = targetBreakdown.find((t) => t.category === 'Careplan');

    return {
      coach: name,
      assigned: theirLeads.length,
      activeLeads: activeLeadsCount,
      renewals,
      conversion: activeLeadsCount ? ((renewals / activeLeadsCount) * 100).toFixed(1) : '0.0',
      revenue,
      incentive: incentiveTotal,
      targetBreakdown,
      careplanRenewedCount: careplanRow?.converted ?? 0,
      careplanEligiblePct: careplanRow?.rate ?? 0,
      careplanRevenue: careplanRow?.revenue ?? 0,
      careplanIncentive: careplanRow?.incentive ?? 0,
      nutra,
      cgm,
      bca,
      medicine,
    };
  });

  const categoryRows = Object.values(
    (payments ?? []).reduce((acc: Record<string, any>, p: any) => {
      const key = p.category_id ?? 'uncategorised';
      const name = p.payment_categories?.name ?? 'Uncategorised';
      if (!acc[key]) acc[key] = { name, revenue: 0, count: 0, incentive: 0 };
      acc[key].revenue += Number(p.amount ?? 0);
      acc[key].count += 1;
      if (p.category_id && targetTieredCategoryIds.has(p.category_id)) return acc; // added from coachRows below
      const rule = findApplicableRule(incentiveRules ?? [], p.category_id ?? null, activeMonth);
      acc[key].incentive += calculateIncentive(rule, Number(p.amount ?? 0)).amount;
      return acc;
    }, {})
  );
  // Target-tiered incentive is NOT folded into "Revenue by Product/Service"
  // below — when a group pools multiple categories (e.g. Careplan's 3 team
  // variants), there's no single correct category to attribute that
  // incentive amount to. Each category in the group still shows its own
  // REVENUE there (so the Field/Inside Sales/plain split stays visible),
  // but its Incentive column stays 0 for any target-tiered category — the
  // one correct combined incentive number lives only in the "Target
  // achievement" table below, computed once per group.

  const totalRevenueBreakdown: BreakdownRow[] = categoryRows
    .filter((r: any) => r.revenue > 0)
    .sort((a: any, b: any) => b.revenue - a.revenue)
    .map((r: any) => ({ label: r.name, value: `₹${r.revenue.toLocaleString('en-IN')}` }));

  return (
    <div>
      <h1 className="text-xl font-semibold text-slate-900 mb-1">Revenue &amp; Incentives</h1>
      <p className="text-sm text-slate-500 mb-4">Admin-only view across all coaches</p>

      <MonthTabs availableMonths={availableMonths} activeMonth={activeMonth} />

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-4">
        <StatCard label="Total Assigned Leads" value={totalAssigned} />
        <StatCard label="Renewal Conversion Rate" value={`${conversionRate}%`} accent="blue" />
        <StatCard label="Verified Transactions" value={payments.length} accent="purple" />
        <StatCard label="Pending Verification" value={pendingVerificationCount} accent="amber" />
        <StatCard label="Pending Payments" value={pendingPayments} accent="amber" />
        <StatCard label="Lost Leads" value={lostLeads} accent="red" />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        <BreakdownStatCard label="Total Renewals" total={totalRenewals} accent="green" breakdown={renewedBreakdown} />
        <BreakdownStatCard
          label="Careplan Revenue"
          total={`₹${careplanRevenueTotal.toLocaleString('en-IN')}`}
          accent="purple"
          breakdown={careplanRevenueBreakdown}
          emptyText={careplanRevenueTotal === 0 ? 'No Careplan revenue this month' : undefined}
        />
        <BreakdownStatCard
          label="Total Revenue"
          total={`₹${totalRevenue.toLocaleString('en-IN')}`}
          accent="green"
          breakdown={totalRevenueBreakdown}
          emptyText="No verified revenue this month"
        />
      </div>

      <div className="card overflow-x-auto mt-6">
        <h2 className="text-sm font-semibold text-slate-800 mb-3">Revenue by Product/Service</h2>
        <table className="table-base">
          <thead>
            <tr>
              <th>Category</th>
              <th className="text-right">Transactions</th>
              <th className="text-right">Revenue</th>
              <th className="text-right">Incentive</th>
            </tr>
          </thead>
          <tbody>
            {categoryRows.map((r: any) => (
              <tr key={r.name}>
                <td className="font-medium text-slate-700">{r.name}</td>
                <td className="text-right">{r.count}</td>
                <td className="text-right">₹{r.revenue.toLocaleString('en-IN')}</td>
                <td className="text-right font-medium text-brand-700">
                  ₹{r.incentive.toLocaleString('en-IN')}
                </td>
              </tr>
            ))}
            {categoryRows.length === 0 && (
              <tr>
                <td colSpan={4} className="text-center text-slate-400 py-4">
                  No paid transactions this month yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {coachRows.some((r) => r.targetBreakdown.length > 0) && (() => {
        return (
          <div className="card overflow-x-auto mt-6">
            <h2 className="text-sm font-semibold text-slate-800 mb-3">Target achievement</h2>
            <table className="table-base">
              <thead>
                <tr>
                  <th>Coach</th>
                  {targetTieredGroups.map((g) => (
                    <Fragment key={g.label}>
                      <th className="text-right">{g.label} — Achieved</th>
                      <th className="text-right">{g.label} — Tier Rate</th>
                      <th className="text-right">{g.label} — Incentive</th>
                    </Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                {coachRows
                  .filter((r) => r.targetBreakdown.length > 0)
                  .map((r) => (
                    <tr key={r.coach}>
                      <td className="font-medium text-slate-700">{r.coach}</td>
                      {targetTieredGroups.map((g) => {
                        const tb = r.targetBreakdown.find((t) => t.category === g.label);
                        return (
                          <Fragment key={g.label}>
                            <td className="text-right">
                              {tb
                                ? `${
                                    tb.targetType === 'count' ? tb.achievedValue : `${tb.achievedValue.toFixed(1)}%`
                                  } (${tb.converted}/${tb.target})`
                                : '—'}
                            </td>
                            <td className="text-right">{tb ? `${tb.rate}%` : '—'}</td>
                            <td className="text-right font-medium text-brand-700">
                              {tb ? `₹${tb.incentive.toLocaleString('en-IN')}` : '—'}
                            </td>
                          </Fragment>
                        );
                      })}
                    </tr>
                  ))}
              </tbody>
            </table>
            <p className="text-xs text-slate-400 mt-3">
              Achieved % is against this coach&apos;s raw Active leads count (not the rounded
              Target shown in the fraction) — 20% of Active leads converted is the baseline
              tier, 30% the next, 40% the top. A coach with 0 Active leads shows &quot;—&quot;
              for a % ladder category — there&apos;s nothing to divide by. Active/Inactive
              comes from the sheet&apos;s own Column I, separate from the portal&apos;s
              workflow status.
            </p>
          </div>
        );
      })()}

      <div className="card overflow-x-auto mt-6">
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-sm font-semibold text-slate-800">Coach-wise Detailed Report</h2>
          <ExportCoachReportButton
            month={activeMonth}
            careplanTarget={careplanTargetCount}
            rows={coachRows.map((r) => ({
              coach: r.coach,
              totalLeads: r.assigned,
              activeLeads: r.activeLeads,
              careplanRenewed: r.careplanRenewedCount,
              careplanEligiblePct: r.careplanEligiblePct,
              careplanRevenue: r.careplanRevenue,
              careplanIncentive: r.careplanIncentive,
              nutraRevenue: r.nutra.revenue,
              nutraIncentive: r.nutra.incentive,
              cgmRevenue: r.cgm.revenue,
              cgmIncentive: r.cgm.incentive,
              bcaRevenue: r.bca.revenue,
              bcaIncentive: r.bca.incentive,
              medicineRevenue: r.medicine.revenue,
              medicineIncentive: r.medicine.incentive,
              totalIncentive: r.incentive,
            }))}
          />
        </div>
        <p className="text-xs text-slate-400 mb-3">
          Target count is the lowest Careplan tier threshold configured for this month — the same
          for every coach. Nutra/CGM/BCA/Medicine have no target of their own; they&apos;re simple
          %/fixed-rate categories.
        </p>
        <table className="table-base">
          <thead>
            <tr>
              <th rowSpan={2} className="align-bottom">Coach</th>
              <th rowSpan={2} className="text-right align-bottom">Total Leads</th>
              <th rowSpan={2} className="text-right align-bottom">Active Leads</th>
              <th colSpan={5} className="text-center border-l border-slate-200">Careplan</th>
              <th colSpan={2} className="text-center border-l border-slate-200">Nutra</th>
              <th colSpan={2} className="text-center border-l border-slate-200">CGM</th>
              <th colSpan={2} className="text-center border-l border-slate-200">BCA</th>
              <th colSpan={2} className="text-center border-l border-slate-200">Medicine</th>
              <th rowSpan={2} className="text-right align-bottom border-l border-slate-200">
                Total Incentive
              </th>
            </tr>
            <tr>
              <th className="text-right border-l border-slate-200">Target</th>
              <th className="text-right">Renewed</th>
              <th className="text-right">Eligible %</th>
              <th className="text-right">Revenue</th>
              <th className="text-right">Incentive</th>
              <th className="text-right border-l border-slate-200">Revenue</th>
              <th className="text-right">Incentive</th>
              <th className="text-right border-l border-slate-200">Revenue</th>
              <th className="text-right">Incentive</th>
              <th className="text-right border-l border-slate-200">Revenue</th>
              <th className="text-right">Incentive</th>
              <th className="text-right border-l border-slate-200">Revenue</th>
              <th className="text-right">Incentive</th>
            </tr>
          </thead>
          <tbody>
            {coachRows.map((r) => (
              <tr key={r.coach}>
                <td className="font-medium text-slate-700">{r.coach}</td>
                <td className="text-right">{r.assigned}</td>
                <td className="text-right">{r.activeLeads}</td>
                <td className="text-right border-l border-slate-200">{careplanTargetCount}</td>
                <td className="text-right">{r.careplanRenewedCount}</td>
                <td className="text-right">{r.careplanEligiblePct}%</td>
                <td className="text-right">₹{r.careplanRevenue.toLocaleString('en-IN')}</td>
                <td className="text-right font-medium text-brand-700">
                  ₹{r.careplanIncentive.toLocaleString('en-IN')}
                </td>
                <td className="text-right border-l border-slate-200">
                  ₹{r.nutra.revenue.toLocaleString('en-IN')}
                </td>
                <td className="text-right font-medium text-brand-700">
                  ₹{r.nutra.incentive.toLocaleString('en-IN')}
                </td>
                <td className="text-right border-l border-slate-200">
                  ₹{r.cgm.revenue.toLocaleString('en-IN')}
                </td>
                <td className="text-right font-medium text-brand-700">
                  ₹{r.cgm.incentive.toLocaleString('en-IN')}
                </td>
                <td className="text-right border-l border-slate-200">
                  ₹{r.bca.revenue.toLocaleString('en-IN')}
                </td>
                <td className="text-right font-medium text-brand-700">
                  ₹{r.bca.incentive.toLocaleString('en-IN')}
                </td>
                <td className="text-right border-l border-slate-200">
                  ₹{r.medicine.revenue.toLocaleString('en-IN')}
                </td>
                <td className="text-right font-medium text-brand-700">
                  ₹{r.medicine.incentive.toLocaleString('en-IN')}
                </td>
                <td className="text-right font-semibold text-brand-700 border-l border-slate-200">
                  ₹{r.incentive.toLocaleString('en-IN')}
                </td>
              </tr>
            ))}
            {coachRows.length === 0 && (
              <tr>
                <td colSpan={16} className="text-center text-slate-400 py-4">
                  No coaches with leads this month yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

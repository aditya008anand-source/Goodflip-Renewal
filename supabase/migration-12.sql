-- ---------------------------------------------------------------------------
-- Allow every signed-in user (not just admins) to READ the incentive config
-- tables — needed so a coach's own Revenue & Incentives page can correctly
-- compute their achievement %/tier rate/incentive amount. Insert/update/
-- delete on these tables stays admin-only (the existing "for all ...
-- using (public.is_admin())" policies below are untouched and still gate
-- every write).
-- ---------------------------------------------------------------------------

drop policy if exists incentive_settings_select_all on public.incentive_settings;
create policy incentive_settings_select_all on public.incentive_settings
  for select using (true);

drop policy if exists incentive_target_tiers_select_all on public.incentive_target_tiers;
create policy incentive_target_tiers_select_all on public.incentive_target_tiers
  for select using (true);

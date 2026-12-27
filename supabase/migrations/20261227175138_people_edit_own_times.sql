-- People may edit their own Start, End and leave days, while an admin allows it.
--
-- 20261118090000 made every schedule admin-only. The owner chose (2026-12-27)
-- to let people set three things on their own schedule -- Start, End and
-- annual leave days -- with a switch for admins to allow or stop it. Workdays
-- and Ramadan / shorter periods stay with the admin.
--
-- user_settings' policies do not change: a direct write is still admin-only.
-- People get one more narrow door, set_my_schedule(), beside
-- set_my_reminder(). It reads the switch itself, so turning it off stops the
-- write here and not only in the app. Nobody's schedule is changed by this
-- migration.

-- The switch. On from the start, as the owner asked. Only an admin can update
-- app_settings (app_settings_update_admin); anyone signed in reads it.
ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS allow_schedule_edit boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.set_my_schedule(p_start text, p_end text, p_leave_days numeric)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_allow   boolean;
  v_default jsonb;
  v_target  int;
  v_patch   jsonb;
  v_saved   jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to change your schedule.' USING ERRCODE = '42501';
  END IF;

  SELECT allow_schedule_edit, default_settings INTO v_allow, v_default
  FROM public.app_settings WHERE id = 1;
  IF v_allow IS DISTINCT FROM true AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Your admin has turned off schedule editing.' USING ERRCODE = 'P0001';
  END IF;

  IF p_start IS NULL OR p_start !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     OR p_end IS NULL OR p_end !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RAISE EXCEPTION 'Set both a Start and an End time.' USING ERRCODE = '22023';
  END IF;
  -- NaN sorts above every number, so the upper bound refuses it too.
  IF p_leave_days IS NULL OR p_leave_days < 0 OR p_leave_days > 365 THEN
    RAISE EXCEPTION 'Annual leave days must be between 0 and 365.' USING ERRCODE = '22023';
  END IF;

  -- The daily target is Start to End, worked out here rather than taken from
  -- the caller. An End before the Start runs past midnight, as in the app.
  v_target := (extract(epoch FROM (p_end::time - p_start::time)) / 60)::int;
  IF v_target < 0 THEN v_target := v_target + 1440; END IF;
  IF v_target = 0 THEN
    RAISE EXCEPTION 'End has to be after Start.' USING ERRCODE = '22023';
  END IF;

  v_patch := jsonb_build_object('standardIn', p_start, 'standardOut', p_end,
                                'targetMin', v_target, 'annualLeaveDays', p_leave_days);

  -- No row yet: start from the team schedule, as set_my_reminder() does.
  INSERT INTO public.user_settings (user_id, settings)
  VALUES (v_uid, COALESCE(v_default, '{}'::jsonb) || v_patch)
  ON CONFLICT (user_id) DO UPDATE
    SET settings = public.user_settings.settings || v_patch
  RETURNING settings INTO v_saved;
  RETURN v_saved;
END $$;

REVOKE ALL ON FUNCTION public.set_my_schedule(text, text, numeric) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_my_schedule(text, text, numeric) TO authenticated;

-- The Activity Log records the switch being flipped. Same function as
-- 20261122120000, with allow_schedule_edit added in its three places.
CREATE OR REPLACE FUNCTION public.log_app_settings_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare
  v_actor uuid := auth.uid();
  v_actor_email text;
  v_labels jsonb := '[]'::jsonb;
  v_label_count int := 0;
begin
  if old.label_overrides is distinct from new.label_overrides then
    select coalesce(jsonb_agg(k ORDER BY k), '[]'::jsonb), count(*)
      into v_labels, v_label_count
      from (
        select distinct k from (
          select l.lang, s.k
            from (values ('en'), ('ar')) as l(lang)
            cross join lateral (
              select jsonb_object_keys(coalesce(old.label_overrides -> l.lang, '{}'::jsonb)) as k
              union
              select jsonb_object_keys(coalesce(new.label_overrides -> l.lang, '{}'::jsonb))
            ) s
           where (old.label_overrides -> l.lang -> s.k) is distinct from (new.label_overrides -> l.lang -> s.k)
        ) changed
      ) keys;
    if v_label_count > 20 then
      v_labels := (select jsonb_agg(e) from (select e from jsonb_array_elements(v_labels) e limit 20) t);
    end if;
  end if;

  if old.announcement is not distinct from new.announcement
     and old.announcement_active is not distinct from new.announcement_active
     and old.announcement_until is not distinct from new.announcement_until
     and old.allow_registration is not distinct from new.allow_registration
     and old.allow_schedule_edit is not distinct from new.allow_schedule_edit
     and old.default_settings is not distinct from new.default_settings
     and v_label_count = 0
  then
    return new;
  end if;

  select email into v_actor_email from public.profiles where id = v_actor;

  insert into public.audit_log(
    actor_id, actor_email, action, table_name, record_id,
    old_values, new_values
  ) values (
    v_actor, v_actor_email, 'app_settings_change', 'app_settings', new.id::text,
    jsonb_build_object(
      'announcement', old.announcement, 'announcement_active', old.announcement_active,
      'announcement_until', old.announcement_until,
      'allow_registration', old.allow_registration,
      'allow_schedule_edit', old.allow_schedule_edit,
      'default_settings', old.default_settings
    ),
    jsonb_build_object(
      'announcement', new.announcement, 'announcement_active', new.announcement_active,
      'announcement_until', new.announcement_until,
      'allow_registration', new.allow_registration,
      'allow_schedule_edit', new.allow_schedule_edit,
      'default_settings', new.default_settings
    ) || case when v_label_count > 0
              then jsonb_build_object('labels_changed', v_labels, 'labels_changed_count', v_label_count)
              else '{}'::jsonb end
  );

  return new;
end;
$$;

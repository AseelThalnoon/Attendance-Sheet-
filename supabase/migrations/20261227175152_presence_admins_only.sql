-- Who clocked in today, and when, is for admins.
--
-- The Overview's "In today" list showed everyone when their colleagues came
-- and went, and people minded (owner, 2026-12-27). The app has replaced it
-- with "Coming up", which reads only the person's own record, and no longer
-- calls this function. But any signed-in account still could, and would get
-- everybody's exact clock-in and clock-out times.
--
-- Someone who isn't an admin now gets an empty list rather than an error: a
-- phone still running the previous release then says "Nobody has clocked in
-- yet" instead of showing a failure. Admins are unaffected, as is the Team
-- tab, which never used this.
CREATE OR REPLACE FUNCTION public.list_today_presence(p_date date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF NOT coalesce(public.is_admin(), false) THEN
    RETURN '[]'::jsonb;
  END IF;
  IF abs(p_date - current_date) > 1 THEN
    RAISE EXCEPTION 'p_date must be within one day of the current date';
  END IF;

  RETURN (
    SELECT coalesce(jsonb_agg(u), '[]'::jsonb)
    FROM (
      SELECT jsonb_build_object(
        'user_id', p.id,
        'full_name', p.full_name,
        'email', CASE WHEN coalesce(btrim(p.full_name), '') = '' THEN p.email END,
        'avatar_updated_at', p.avatar_updated_at,
        'clock_in', e.clock_in,
        'clock_out', e.clock_out
      ) AS u
      FROM public.entries e
      JOIN public.profiles p ON p.id = e.user_id
      WHERE e.date = p_date
        AND e.clock_in IS NOT NULL
        AND (e.clock_out IS NULL
             OR e.type NOT IN ('leave', 'sick', 'holiday', 'other'))
    ) sub
  );
END;
$$;
REVOKE ALL ON FUNCTION public.list_today_presence(date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.list_today_presence(date) TO authenticated;

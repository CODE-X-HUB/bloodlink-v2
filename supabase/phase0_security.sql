-- ============================================================
-- BloodLink — PHASE 0: Donor search fix + permission lockdown
-- Run the WHOLE file once in Supabase -> SQL Editor -> New query.
--
--  * Changes ONLY functions, triggers and policies. No table is
--    dropped and no row is modified or deleted.
--  * Runs as one transaction: if anything fails, nothing is applied.
--  * Safe to run twice.
-- ============================================================


-- ─── 0. SAFETY CHECK ─────────────────────────────────────────
-- Stops with a clear message if your database is missing something.
DO $$
DECLARE
    t       text;
    missing text[] := ARRAY[]::text[];
BEGIN
    FOREACH t IN ARRAY ARRAY['profiles','health_centre_codes','health_centres',
                             'donors','blood_requests','matches','alerts','donations']
    LOOP
        IF to_regclass('public.' || t) IS NULL THEN
            missing := missing || t;
        END IF;
    END LOOP;

    IF array_length(missing, 1) > 0 THEN
        RAISE EXCEPTION 'Missing tables: %. Run schema.sql first, then run this file again.',
            array_to_string(missing, ', ');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = 'blood_requests'
                     AND column_name = 'health_centre_id') THEN
        RAISE EXCEPTION 'blood_requests has no health_centre_id column - your tables look like the old v2 schema. Run the v3 schema.sql first.';
    END IF;
END $$;


-- ─── 1. FIX: DONOR SEARCH FUNCTION ───────────────────────────
-- The old version failed on EVERY call (HAVING without GROUP BY), so the
-- alert function could never find donors and no email was ever sent.
-- It could also crash when donor and hospital share the same coordinates.
CREATE OR REPLACE FUNCTION public.nearby_donors(
    req_lat   FLOAT,
    req_lng   FLOAT,
    radius_km INT,
    b_type    TEXT[]
)
RETURNS TABLE (
    id              UUID,
    user_id         UUID,
    blood_type      TEXT,
    latitude        DECIMAL,
    longitude       DECIMAL,
    state           TEXT,
    address         TEXT,
    is_available    BOOLEAN,
    last_donated_at DATE,
    total_donations INT,
    distance_km     FLOAT
)
LANGUAGE sql STABLE AS $$
    SELECT t.id, t.user_id, t.blood_type, t.latitude, t.longitude, t.state,
           t.address, t.is_available, t.last_donated_at, t.total_donations,
           t.distance_km
    FROM (
        SELECT d.id, d.user_id, d.blood_type, d.latitude, d.longitude, d.state,
               d.address, d.is_available, d.last_donated_at, d.total_donations,
               ( 6371 * acos( LEAST(1.0, GREATEST(-1.0,
                   cos(radians(req_lat)) * cos(radians(d.latitude::FLOAT))
                   * cos(radians(d.longitude::FLOAT) - radians(req_lng))
                   + sin(radians(req_lat)) * sin(radians(d.latitude::FLOAT))
               ))) )::FLOAT AS distance_km
        FROM public.donors d
        WHERE d.is_available = TRUE
          AND d.blood_type = ANY(b_type)
          AND d.latitude  IS NOT NULL
          AND d.longitude IS NOT NULL
    ) t
    WHERE t.distance_km <= radius_km
    ORDER BY t.distance_km ASC
    LIMIT 10;
$$;


-- ─── 2. ROLE VALUES ──────────────────────────────────────────
-- Makes sure the roles allowed are exactly donor / health_centre / admin.
-- NOT VALID = old rows are not re-checked, new rows are.
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check
    CHECK (role IN ('donor','health_centre','admin')) NOT VALID;


-- ─── 3. HELPER FUNCTIONS ─────────────────────────────────────
-- SECURITY DEFINER lets policies look things up without triggering
-- each other's policies (which would loop forever).
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin');
$$;

CREATE OR REPLACE FUNCTION public.my_donor_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT id FROM public.donors WHERE user_id = auth.uid() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.my_hc_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT id FROM public.health_centres WHERE user_id = auth.uid() LIMIT 1;
$$;

-- Does this blood request belong to the signed-in health centre?
CREATE OR REPLACE FUNCTION public.hc_owns_request(p_request_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM public.blood_requests
                   WHERE id = p_request_id AND health_centre_id = public.my_hc_id());
$$;

-- Was the signed-in donor matched to this blood request?
CREATE OR REPLACE FUNCTION public.donor_has_match(p_request_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM public.matches
                   WHERE request_id = p_request_id AND donor_id = public.my_donor_id());
$$;

-- Has this donor been matched to one of the signed-in centre's requests?
CREATE OR REPLACE FUNCTION public.hc_can_see_donor(p_donor_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM public.matches m
                   JOIN public.blood_requests br ON br.id = m.request_id
                   WHERE m.donor_id = p_donor_id
                     AND br.health_centre_id = public.my_hc_id());
$$;

-- Same check, starting from the donor's user id (used for profile names)
CREATE OR REPLACE FUNCTION public.hc_can_see_donor_user(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM public.donors d
                   JOIN public.matches m ON m.donor_id = d.id
                   JOIN public.blood_requests br ON br.id = m.request_id
                   WHERE d.user_id = p_user_id
                     AND br.health_centre_id = public.my_hc_id());
$$;

-- Is this an ACCEPTED match belonging to the signed-in donor?
CREATE OR REPLACE FUNCTION public.is_my_accepted_match(p_match_id uuid, p_request_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM public.matches
                   WHERE id = p_match_id AND request_id = p_request_id
                     AND donor_id = public.my_donor_id() AND status = 'accepted');
$$;


-- ─── 4. TRIGGERS: PROTECT FIELDS RLS CANNOT PROTECT ──────────
-- Nobody can change their own role (stops donor -> admin).
CREATE OR REPLACE FUNCTION public.protect_profile_role()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NEW.role IS DISTINCT FROM OLD.role
       AND auth.uid() IS NOT NULL
       AND NOT public.is_admin() THEN
        RAISE EXCEPTION 'You are not allowed to change a role.';
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS profiles_protect_role ON public.profiles;
CREATE TRIGGER profiles_protect_role BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.protect_profile_role();

-- Donors cannot edit their own donation total.
CREATE OR REPLACE FUNCTION public.protect_donor_fields()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NEW.total_donations IS DISTINCT FROM OLD.total_donations
       AND auth.uid() IS NOT NULL
       AND NOT public.is_admin() THEN
        RAISE EXCEPTION 'Donation totals can only be updated by the system.';
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS donors_protect_fields ON public.donors;
CREATE TRIGGER donors_protect_fields BEFORE UPDATE ON public.donors
    FOR EACH ROW EXECUTE FUNCTION public.protect_donor_fields();


-- ─── 5. SERVER-SIDE FUNCTIONS THE WEBSITE CALLS ──────────────

-- 5a. Health-centre registration: check a code WITHOUT exposing the code list
CREATE OR REPLACE FUNCTION public.validate_hc_code(p_code text)
RETURNS TABLE (id uuid, code text, hospital_name text, hospital_address text, state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT c.id, c.code, c.hospital_name, c.hospital_address, c.state
    FROM public.health_centre_codes c
    WHERE c.code = upper(trim(p_code)) AND c.is_used = false
    LIMIT 1;
$$;

-- 5b. Health-centre registration: the ONLY way to become a health centre.
-- Validates the code, creates profile + centre, locks the code - atomically.
CREATE OR REPLACE FUNCTION public.register_health_centre(
    p_code text, p_full_name text, p_phone text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_uid   uuid := auth.uid();
    v_code  public.health_centre_codes%ROWTYPE;
    v_hc_id uuid;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'You must be signed in to register a health centre.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid) THEN
        RAISE EXCEPTION 'This account already has a profile.';
    END IF;

    SELECT * INTO v_code FROM public.health_centre_codes
    WHERE code = upper(trim(p_code)) AND is_used = false
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid or already used access code.';
    END IF;

    INSERT INTO public.profiles (id, full_name, phone, role)
    VALUES (v_uid, trim(p_full_name), trim(p_phone), 'health_centre');

    INSERT INTO public.health_centres
        (user_id, code_id, hospital_name, hospital_address, state, is_verified)
    VALUES
        (v_uid, v_code.id, v_code.hospital_name, v_code.hospital_address, v_code.state, true)
    RETURNING id INTO v_hc_id;

    UPDATE public.health_centre_codes
    SET is_used = true, assigned_to = v_uid, used_at = now()
    WHERE id = v_code.id;

    RETURN v_hc_id;
END $$;

-- 5c. Donor accepts / declines from the dashboard (same rules as the email link)
CREATE OR REPLACE FUNCTION public.respond_to_match(p_match_id uuid, p_response text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_donor_id uuid := public.my_donor_id();
    v_match    public.matches%ROWTYPE;
    v_req      public.blood_requests%ROWTYPE;
BEGIN
    IF v_donor_id IS NULL THEN
        RAISE EXCEPTION 'Only registered donors can respond to requests.';
    END IF;
    IF p_response NOT IN ('accepted', 'declined') THEN
        RAISE EXCEPTION 'Invalid response.';
    END IF;

    SELECT * INTO v_match FROM public.matches
    WHERE id = p_match_id AND donor_id = v_donor_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'This request was not sent to you.';
    END IF;
    IF v_match.status <> 'pending' THEN
        RAISE EXCEPTION 'You have already responded to this request.';
    END IF;

    SELECT * INTO v_req FROM public.blood_requests
    WHERE id = v_match.request_id FOR UPDATE;
    IF v_req.status NOT IN ('open', 'matched') THEN
        RAISE EXCEPTION 'This request is no longer available.';
    END IF;

    UPDATE public.matches
    SET status = p_response, responded_at = now()
    WHERE id = p_match_id;

    IF p_response = 'accepted' THEN
        UPDATE public.blood_requests SET status = 'matched' WHERE id = v_req.id;
        UPDATE public.donors SET is_available = false WHERE id = v_donor_id;
        UPDATE public.matches SET status = 'expired'
        WHERE request_id = v_req.id AND status = 'pending' AND id <> p_match_id;
    END IF;

    RETURN jsonb_build_object('status', p_response, 'request_id', v_req.id);
END $$;


-- ─── 6. WHO MAY CALL WHICH FUNCTION ──────────────────────────
REVOKE ALL ON FUNCTION
    public.is_admin(), public.my_donor_id(), public.my_hc_id(),
    public.hc_owns_request(uuid), public.donor_has_match(uuid),
    public.hc_can_see_donor(uuid), public.hc_can_see_donor_user(uuid),
    public.is_my_accepted_match(uuid, uuid),
    public.validate_hc_code(text),
    public.register_health_centre(text, text, text),
    public.respond_to_match(uuid, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.is_admin(), public.my_donor_id(), public.my_hc_id(),
    public.hc_owns_request(uuid), public.donor_has_match(uuid),
    public.hc_can_see_donor(uuid), public.hc_can_see_donor_user(uuid),
    public.is_my_accepted_match(uuid, uuid),
    public.register_health_centre(text, text, text),
    public.respond_to_match(uuid, text)
TO authenticated;

-- Needed BEFORE sign-up, so the not-yet-logged-in visitor can call it
GRANT EXECUTE ON FUNCTION public.validate_hc_code(text) TO anon, authenticated;

-- Only the server (Edge Functions) may run the donor search
REVOKE ALL ON FUNCTION public.nearby_donors(FLOAT, FLOAT, INT, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nearby_donors(FLOAT, FLOAT, INT, TEXT[]) TO service_role;


-- ─── 7. REPLACE EVERY OLD POLICY ─────────────────────────────
-- Removes all existing policies (the old ones allowed almost everything)
DO $$
DECLARE r record;
BEGIN
    FOR r IN
        SELECT schemaname, tablename, policyname FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename IN ('profiles','health_centre_codes','health_centres','donors',
                            'blood_requests','matches','alerts','donations','live_locations')
    LOOP
        EXECUTE format('DROP POLICY %I ON %I.%I', r.policyname, r.schemaname, r.tablename);
    END LOOP;
END $$;

ALTER TABLE public.profiles            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_centre_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_centres      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.donors              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blood_requests      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alerts              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.donations           ENABLE ROW LEVEL SECURITY;

-- PROFILES: you see yourself; admin sees all; a centre sees donors matched to it.
-- Self sign-up can only ever create a DONOR (centres go through register_health_centre).
CREATE POLICY profiles_select ON public.profiles FOR SELECT TO authenticated
    USING (id = auth.uid() OR public.is_admin() OR public.hc_can_see_donor_user(id));
CREATE POLICY profiles_insert_donor ON public.profiles FOR INSERT TO authenticated
    WITH CHECK (id = auth.uid() AND role = 'donor');
CREATE POLICY profiles_update_own ON public.profiles FOR UPDATE TO authenticated
    USING (id = auth.uid()) WITH CHECK (id = auth.uid());

-- ACCESS CODES: admin only. (Visitors use validate_hc_code instead.)
CREATE POLICY codes_admin_all ON public.health_centre_codes FOR ALL TO authenticated
    USING (public.is_admin()) WITH CHECK (public.is_admin());

-- HEALTH CENTRES: any signed-in user can read names; only admin can edit.
-- (Rows are created by register_health_centre.)
CREATE POLICY hc_select ON public.health_centres FOR SELECT TO authenticated
    USING (true);
CREATE POLICY hc_admin_update ON public.health_centres FOR UPDATE TO authenticated
    USING (public.is_admin()) WITH CHECK (public.is_admin());

-- DONORS: you see yourself; admin sees all; a centre sees its matched donors.
CREATE POLICY donors_select ON public.donors FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR public.is_admin() OR public.hc_can_see_donor(id));
CREATE POLICY donors_insert_own ON public.donors FOR INSERT TO authenticated
    WITH CHECK (user_id = auth.uid() AND total_donations = 0);
CREATE POLICY donors_update_own ON public.donors FOR UPDATE TO authenticated
    USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- BLOOD REQUESTS: a centre manages its own; a donor sees requests sent to them.
CREATE POLICY requests_select ON public.blood_requests FOR SELECT TO authenticated
    USING (health_centre_id = public.my_hc_id()
           OR public.is_admin()
           OR public.donor_has_match(id));
CREATE POLICY requests_insert_hc ON public.blood_requests FOR INSERT TO authenticated
    WITH CHECK (health_centre_id IN (SELECT id FROM public.health_centres
                                     WHERE user_id = auth.uid() AND is_verified = true));
CREATE POLICY requests_update_hc ON public.blood_requests FOR UPDATE TO authenticated
    USING      (health_centre_id = public.my_hc_id() OR public.is_admin())
    WITH CHECK (health_centre_id = public.my_hc_id() OR public.is_admin());

-- MATCHES: the donor and the centre involved can read.
-- A centre may only EXPIRE matches (used when it cancels a request).
-- Donor responses go through respond_to_match().
CREATE POLICY matches_select ON public.matches FOR SELECT TO authenticated
    USING (donor_id = public.my_donor_id()
           OR public.hc_owns_request(request_id)
           OR public.is_admin());
CREATE POLICY matches_hc_expire ON public.matches FOR UPDATE TO authenticated
    USING      (public.hc_owns_request(request_id))
    WITH CHECK (public.hc_owns_request(request_id) AND status = 'expired');

-- ALERTS (contains donor emails): admin read only. Edge Functions write.
CREATE POLICY alerts_admin_select ON public.alerts FOR SELECT TO authenticated
    USING (public.is_admin());

-- DONATIONS: donor, the centre it belongs to, and admin can read.
CREATE POLICY donations_select ON public.donations FOR SELECT TO authenticated
    USING (donor_id = public.my_donor_id()
           OR public.hc_owns_request(request_id)
           OR public.is_admin());

-- LIVE LOCATIONS (only if you created that table in the tracking step)
DO $$
BEGIN
    IF to_regclass('public.live_locations') IS NOT NULL THEN
        ALTER TABLE public.live_locations ENABLE ROW LEVEL SECURITY;

        -- A donor can only broadcast for a match THEY have ACCEPTED
        CREATE POLICY live_insert_donor ON public.live_locations FOR INSERT TO authenticated
            WITH CHECK (donor_id = public.my_donor_id()
                        AND public.is_my_accepted_match(match_id, request_id));
        CREATE POLICY live_update_donor ON public.live_locations FOR UPDATE TO authenticated
            USING (donor_id = public.my_donor_id())
            WITH CHECK (donor_id = public.my_donor_id());
        -- Only that donor and the centre that owns the request can watch
        CREATE POLICY live_select ON public.live_locations FOR SELECT TO authenticated
            USING (donor_id = public.my_donor_id()
                   OR public.hc_owns_request(request_id));
    END IF;
END $$;

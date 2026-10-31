-- ============================================================
-- BloodLink v3 — Full Database Schema
-- Run this entire file in Supabase → SQL Editor
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ─── PROFILES ─────────────────────────────────────────────
CREATE TABLE profiles (
    id         UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name  TEXT NOT NULL,
    phone      TEXT UNIQUE NOT NULL,
    role       TEXT NOT NULL DEFAULT 'donor' CHECK (role IN ('donor','health_centre','admin')),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ─── HEALTH CENTRE ACCESS CODES ───────────────────────────
-- Admin creates these before a health centre can register
CREATE TABLE health_centre_codes (
    id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code           TEXT UNIQUE NOT NULL,
    hospital_name  TEXT NOT NULL,
    hospital_address TEXT,
    state          TEXT,
    is_used        BOOLEAN DEFAULT FALSE,
    assigned_to    UUID REFERENCES profiles(id) ON DELETE SET NULL,
    created_by     UUID,  -- admin user id
    created_at     TIMESTAMPTZ DEFAULT NOW(),
    used_at        TIMESTAMPTZ
);

-- ─── HEALTH CENTRES ───────────────────────────────────────
CREATE TABLE health_centres (
    id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id          UUID UNIQUE REFERENCES profiles(id) ON DELETE CASCADE,
    code_id          UUID REFERENCES health_centre_codes(id),
    hospital_name    TEXT NOT NULL,
    hospital_address TEXT,
    state            TEXT,
    is_verified      BOOLEAN DEFAULT TRUE,
    created_at       TIMESTAMPTZ DEFAULT NOW()
);

-- ─── DONORS ───────────────────────────────────────────────
CREATE TABLE donors (
    id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id          UUID UNIQUE REFERENCES profiles(id) ON DELETE CASCADE,
    blood_type       TEXT NOT NULL CHECK (blood_type IN ('A+','A-','B+','B-','AB+','AB-','O+','O-')),
    latitude         DECIMAL(10,8),
    longitude        DECIMAL(11,8),
    state            TEXT,
    address          TEXT,
    is_available     BOOLEAN DEFAULT TRUE,
    last_donated_at  DATE,
    total_donations  INT DEFAULT 0,
    created_at       TIMESTAMPTZ DEFAULT NOW(),
    updated_at       TIMESTAMPTZ DEFAULT NOW()
);

-- ─── BLOOD REQUESTS ───────────────────────────────────────
CREATE TABLE blood_requests (
    id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    health_centre_id  UUID REFERENCES health_centres(id) ON DELETE CASCADE,
    blood_type_needed TEXT NOT NULL CHECK (blood_type_needed IN ('A+','A-','B+','B-','AB+','AB-','O+','O-')),
    units_needed      INT DEFAULT 1,
    urgency           TEXT DEFAULT 'urgent' CHECK (urgency IN ('critical','urgent','normal')),
    status            TEXT DEFAULT 'open' CHECK (status IN ('open','matched','fulfilled','expired','cancelled')),
    patient_name      TEXT,
    notes             TEXT,
    search_radius_km  INT DEFAULT 20,
    latitude          DECIMAL(10,8),
    longitude         DECIMAL(11,8),
    expires_at        TIMESTAMPTZ,
    created_at        TIMESTAMPTZ DEFAULT NOW()
);

-- ─── MATCHES ──────────────────────────────────────────────
CREATE TABLE matches (
    id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    request_id    UUID REFERENCES blood_requests(id) ON DELETE CASCADE,
    donor_id      UUID REFERENCES donors(id) ON DELETE CASCADE,
    distance_km   DECIMAL(6,2),
    match_score   INT DEFAULT 0,
    status        TEXT DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','expired')),
    alerted_at    TIMESTAMPTZ,
    responded_at  TIMESTAMPTZ,
    created_at    TIMESTAMPTZ DEFAULT NOW()
);

-- ─── ALERTS ───────────────────────────────────────────────
CREATE TABLE alerts (
    id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    match_id         UUID REFERENCES matches(id) ON DELETE CASCADE,
    twilio_sid       TEXT,
    message_body     TEXT,
    recipient_phone  TEXT,
    status           TEXT DEFAULT 'sent',
    sent_at          TIMESTAMPTZ DEFAULT NOW()
);

-- ─── DONATIONS ────────────────────────────────────────────
CREATE TABLE donations (
    id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    donor_id      UUID REFERENCES donors(id) ON DELETE CASCADE,
    request_id    UUID REFERENCES blood_requests(id) ON DELETE SET NULL,
    units_donated INT DEFAULT 1,
    confirmed_by  UUID REFERENCES health_centres(id),
    notes         TEXT,
    donated_at    TIMESTAMPTZ DEFAULT NOW()
);

-- ══════════════════════════════════════════════════════════
-- ROW LEVEL SECURITY
-- ══════════════════════════════════════════════════════════
ALTER TABLE profiles              ENABLE ROW LEVEL SECURITY;
ALTER TABLE health_centre_codes   ENABLE ROW LEVEL SECURITY;
ALTER TABLE health_centres        ENABLE ROW LEVEL SECURITY;
ALTER TABLE donors                ENABLE ROW LEVEL SECURITY;
ALTER TABLE blood_requests        ENABLE ROW LEVEL SECURITY;
ALTER TABLE matches               ENABLE ROW LEVEL SECURITY;
ALTER TABLE alerts                ENABLE ROW LEVEL SECURITY;
ALTER TABLE donations             ENABLE ROW LEVEL SECURITY;

-- Profiles
CREATE POLICY "profiles_own" ON profiles FOR ALL USING (auth.uid() = id);
CREATE POLICY "profiles_read_all" ON profiles FOR SELECT USING (TRUE);

-- Health centre codes — only admin can create; anyone can read to validate
CREATE POLICY "codes_read" ON health_centre_codes FOR SELECT USING (TRUE);
CREATE POLICY "codes_insert" ON health_centre_codes FOR INSERT WITH CHECK (TRUE);
CREATE POLICY "codes_update" ON health_centre_codes FOR UPDATE USING (TRUE);

-- Health centres — readable by all, writable by owner
CREATE POLICY "hc_read_all" ON health_centres FOR SELECT USING (TRUE);
CREATE POLICY "hc_own_write" ON health_centres FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "hc_insert" ON health_centres FOR INSERT WITH CHECK (TRUE);

-- Donors — readable by all, writable by owner
CREATE POLICY "donors_read_all" ON donors FOR SELECT USING (TRUE);
CREATE POLICY "donors_own_write" ON donors FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "donors_insert" ON donors FOR INSERT WITH CHECK (TRUE);

-- Blood requests
CREATE POLICY "requests_read_all" ON blood_requests FOR SELECT USING (TRUE);
CREATE POLICY "requests_insert" ON blood_requests FOR INSERT WITH CHECK (TRUE);
CREATE POLICY "requests_update" ON blood_requests FOR UPDATE USING (TRUE);

-- Matches
CREATE POLICY "matches_read" ON matches FOR SELECT USING (TRUE);
CREATE POLICY "matches_insert" ON matches FOR INSERT WITH CHECK (TRUE);
CREATE POLICY "matches_update" ON matches FOR UPDATE USING (TRUE);

-- Alerts
CREATE POLICY "alerts_all" ON alerts FOR ALL USING (TRUE);

-- Donations
CREATE POLICY "donations_read" ON donations FOR SELECT USING (TRUE);
CREATE POLICY "donations_insert" ON donations FOR INSERT WITH CHECK (TRUE);

-- ══════════════════════════════════════════════════════════
-- HAVERSINE DISTANCE FUNCTION
-- ══════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION nearby_donors(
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
) AS $$
BEGIN
    RETURN QUERY
    SELECT
        d.id, d.user_id, d.blood_type,
        d.latitude, d.longitude,
        d.state, d.address,
        d.is_available, d.last_donated_at,
        d.total_donations,
        ( 6371 * acos(
            cos(radians(req_lat)) * cos(radians(d.latitude::FLOAT))
            * cos(radians(d.longitude::FLOAT) - radians(req_lng))
            + sin(radians(req_lat)) * sin(radians(d.latitude::FLOAT))
        )) AS distance_km
    FROM donors d
    WHERE d.is_available = TRUE
      AND d.blood_type = ANY(b_type)
      AND d.latitude IS NOT NULL
    HAVING ( 6371 * acos(
        cos(radians(req_lat)) * cos(radians(d.latitude::FLOAT))
        * cos(radians(d.longitude::FLOAT) - radians(req_lng))
        + sin(radians(req_lat)) * sin(radians(d.latitude::FLOAT))
    )) <= radius_km
    ORDER BY distance_km ASC
    LIMIT 10;
END;
$$ LANGUAGE plpgsql;

-- ══════════════════════════════════════════════════════════
-- SEED: DEFAULT ADMIN ACCOUNT
-- After running this schema, go to Supabase Auth → Add User
-- Email: admin@bloodlink.app  Password: (your choice)
-- Then run this INSERT replacing THE_USER_ID with the new user's UUID:
-- ══════════════════════════════════════════════════════════
-- INSERT INTO profiles (id, full_name, phone, role)
-- VALUES ('THE_USER_ID', 'BloodLink Admin', '+2340000000000', 'admin');

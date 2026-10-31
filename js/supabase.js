// js/supabase.js — BloodLink v3

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm';

// ── REPLACE WITH YOUR SUPABASE PROJECT VALUES ──────────────
const SUPABASE_URL = 'https://bbcfmtaxgggigynzhecu.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJiY2ZtdGF4Z2dnaWd5bnpoZWN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI0MDcwMzksImV4cCI6MjA5Nzk4MzAzOX0.gsneVaCotiqUYpmgngN35U2cv9KAfMYgxLFA7OxJLXs';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// ── BLOOD TYPE COMPATIBILITY ───────────────────────────────
export const COMPATIBLE_DONORS = {
    'A+':  ['A+','A-','O+','O-'],
    'A-':  ['A-','O-'],
    'B+':  ['B+','B-','O+','O-'],
    'B-':  ['B-','O-'],
    'AB+': ['A+','A-','B+','B-','AB+','AB-','O+','O-'],
    'AB-': ['A-','B-','AB-','O-'],
    'O+':  ['O+','O-'],
    'O-':  ['O-'],
};

export const BLOOD_TYPES = ['A+','A-','B+','B-','AB+','AB-','O+','O-'];

// ── AUTH HELPERS ───────────────────────────────────────────
export async function getCurrentUser() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    const { data: profile } = await supabase
        .from('profiles').select('*').eq('id', user.id).single();
    return profile ? { ...user, ...profile } : null;
}

export async function requireAuth(allowedRoles = null) {
    const user = await getCurrentUser();
    if (!user) { window.location.href = '../pages/login.html'; return null; }
    if (allowedRoles && !allowedRoles.includes(user.role)) {
        redirectByRole(user.role); return null;
    }
    return user;
}

export function redirectByRole(role) {
    const map = {
        donor:          '../pages/dashboard-donor.html',
        health_centre:  '../pages/dashboard-hc.html',
        admin:          '../pages/dashboard-admin.html',
    };
    window.location.href = map[role] ?? '../pages/login.html';
}

// ── VALIDATE HEALTH CENTRE CODE ────────────────────────────
export async function validateHCCode(code) {
    const { data, error } = await supabase
        .from('health_centre_codes')
        .select('*')
        .eq('code', code.trim().toUpperCase())
        .eq('is_used', false)
        .single();
    if (error || !data) return null;
    return data;
}

// ── TRIGGER SMS ALERT EDGE FUNCTION ───────────────────────
export async function triggerMatching(requestId) {
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch(`${SUPABASE_URL}/functions/v1/send-alert`, {
        method:  'POST',
        headers: {
            'Content-Type':  'application/json',
            'Authorization': `Bearer ${session?.access_token}`,
        },
        body: JSON.stringify({ request_id: requestId }),
    });
    return res.json();
}

// ── GENERATE RANDOM CODE ───────────────────────────────────
export function generateCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = 'BL-';
    for (let i = 0; i < 3; i++) code += chars[Math.floor(Math.random() * chars.length)];
    code += '-';
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return code; // e.g. BL-K7M-29XP
}

// ── UI HELPERS ─────────────────────────────────────────────
export function showAlert(elId, msg, type = 'error') {
    const el = document.getElementById(elId);
    if (!el) return;
    el.textContent = msg;
    el.className = `alert alert-${type} show`;
}

export function hideAlert(elId) {
    const el = document.getElementById(elId);
    if (el) el.className = 'alert';
}

export function setLoading(btn, loading, label = '') {
    btn.disabled = loading;
    btn.innerHTML = loading
        ? '<span class="spinner"></span> Please wait...'
        : label;
}

export function formatDate(d) {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('en-NG', { day:'numeric', month:'short', year:'numeric' });
}

export function statusBadge(status) {
    const map = {
        open:      'badge-green',  matched:   'badge-blue',
        fulfilled: 'badge-grey',   expired:   'badge-grey',
        cancelled: 'badge-red',    pending:   'badge-orange',
        accepted:  'badge-green',  declined:  'badge-red',
    };
    return `<span class="badge ${map[status] ?? 'badge-grey'}">${status.toUpperCase()}</span>`;
}

export function urgencyBadge(u) {
    const map   = { critical:'badge-red', urgent:'badge-orange', normal:'badge-green' };
    const icons = { critical:'🚨', urgent:'⚠️', normal:'📋' };
    return `<span class="badge ${map[u]}">${icons[u]} ${u.toUpperCase()}</span>`;
}

// ── LIVE TRACKING HELPERS ──────────────────────────────────

// Start or update donor's live location in DB
export async function upsertLiveLocation(matchId, donorId, requestId, coords) {
    const { data: existing } = await supabase
        .from('live_locations')
        .select('id')
        .eq('match_id', matchId)
        .eq('is_active', true)
        .single();

    if (existing) {
        // Update existing row
        const { error } = await supabase
            .from('live_locations')
            .update({
                latitude:  coords.latitude,
                longitude: coords.longitude,
                accuracy:  coords.accuracy  ?? null,
                heading:   coords.heading   ?? null,
                speed:     coords.speed     ?? null,
            })
            .eq('id', existing.id);
        return { error };
    } else {
        // Insert first row for this match
        const { error } = await supabase
            .from('live_locations')
            .insert({
                match_id:   matchId,
                donor_id:   donorId,
                request_id: requestId,
                latitude:   coords.latitude,
                longitude:  coords.longitude,
                accuracy:   coords.accuracy  ?? null,
                heading:    coords.heading   ?? null,
                speed:      coords.speed     ?? null,
                is_active:  true,
            });
        return { error };
    }
}

// Stop live tracking for a match
export async function stopLiveTracking(matchId) {
    const { error } = await supabase
        .from('live_locations')
        .update({ is_active: false })
        .eq('match_id', matchId)
        .eq('is_active', true);
    return { error };
}

// Get current live location for a match (used by HC)
export async function getLiveLocation(matchId) {
    const { data, error } = await supabase
        .from('live_locations')
        .select('*')
        .eq('match_id', matchId)
        .eq('is_active', true)
        .single();
    return { data, error };
}

// Calculate distance between two GPS points in km (Haversine)
export function calcDistance(lat1, lng1, lat2, lng2) {
    const R    = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLng = (lng2 - lng1) * Math.PI / 180;
    const a    =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * Math.PI / 180) *
        Math.cos(lat2 * Math.PI / 180) *
        Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Estimate arrival time based on distance and speed
export function estimateArrival(distanceKm, speedMs) {
    if (!speedMs || speedMs < 0.5) {
        // Donor is not moving — estimate based on walking speed 5km/h
        const minutes = Math.round((distanceKm / 5) * 60);
        return minutes < 1 ? 'Less than 1 min' : `~${minutes} min`;
    }
    const speedKmh = speedMs * 3.6;
    const minutes  = Math.round((distanceKm / speedKmh) * 60);
    return minutes < 1 ? 'Less than 1 min' : `~${minutes} min`;
}

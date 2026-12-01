
// supabase/functions/send-alert/index.ts
// Deploy: supabase functions deploy send-alert --no-verify-jwt

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { donorAlertEmail } from "./email-templates.ts";

// ── CREDENTIALS ───────────────────────────────────────────

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const FROM_EMAIL = Deno.env.get("FROM_EMAIL") ?? "onboarding@resend.dev";
const FROM_NAME = "BloodLink Alert System";

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// ── CORS CONFIGURATION ────────────────────────────────────

// Wildcard is suitable for initial testing.
// Before production, replace "*" with your actual website origin.
const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers":
        "authorization, x-client-info, apikey, content-type",
    "Content-Type": "application/json",
};

function jsonResponse(
    data: Record<string, unknown>,
    status = 200
): Response {
    return new Response(JSON.stringify(data), {
        status,
        headers: corsHeaders,
    });
}

// ── BLOOD TYPE COMPATIBILITY ───────────────────────────────

const COMPATIBLE: Record<string, string[]> = {
    "A+":  ["A+", "A-", "O+", "O-"],
    "A-":  ["A-", "O-"],
    "B+":  ["B+", "B-", "O+", "O-"],
    "B-":  ["B-", "O-"],
    "AB+": ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"],
    "AB-": ["A-", "B-", "AB-", "O-"],
    "O+":  ["O+", "O-"],
    "O-":  ["O-"],
};

// ── SEND EMAIL VIA RESEND ─────────────────────────────────

async function sendEmail(params: {
    to: string;
    subject: string;
    html: string;
    text: string;
}): Promise<string | null> {

    const { to, subject, html, text } = params;

    if (!RESEND_API_KEY) {
        console.error("RESEND_API_KEY is missing.");
        return null;
    }

    try {
        const res = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${RESEND_API_KEY}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                from: `${FROM_NAME} <${FROM_EMAIL}>`,
                to: [to],
                subject,
                html,
                text,
            }),
        });

        const responseText = await res.text();

        let data: { id?: string; message?: string; name?: string };

        try {
            data = JSON.parse(responseText);
        } catch {
            console.error(
                "Resend returned an invalid response:",
                responseText
            );
            return null;
        }

        if (!res.ok) {
            console.error(
                `Resend HTTP error (${res.status}):`,
                JSON.stringify(data)
            );
            return null;
        }

        if (data.id) {
            console.log("Resend email accepted. Email ID:", data.id);
            return data.id;
        }

        console.error("Resend did not return an email ID:", data);
        return null;

    } catch (err: unknown) {
        console.error(
            "Resend fetch error:",
            err instanceof Error ? err.message : String(err)
        );
        return null;
    }
}

// ── MAIN HANDLER ───────────────────────────────────────────

serve(async (req: Request): Promise<Response> => {

    // IMPORTANT: Handle browser preflight before reading JSON.
    if (req.method === "OPTIONS") {
        return new Response(null, {
            status: 204,
            headers: corsHeaders,
        });
    }

    // Only POST requests are accepted.
    if (req.method !== "POST") {
        return jsonResponse(
            { error: "Method not allowed. Use POST." },
            405
        );
    }

    try {

        // ── VALIDATE REQUEST BODY ─────────────────────────

        let body: { request_id?: string };

        try {
            body = await req.json();
        } catch {
            return jsonResponse(
                { error: "Invalid or missing JSON request body." },
                400
            );
        }

        const { request_id } = body;

        if (
            !request_id ||
            typeof request_id !== "string" ||
            !request_id.trim()
        ) {
            return jsonResponse(
                { error: "request_id required" },
                400
            );
        }

        // ── FETCH BLOOD REQUEST ────────────────────────────

        const { data: request, error: reqErr } = await supabase
            .from("blood_requests")
            .select(`
                *,
                health_centres (
                    hospital_name,
                    hospital_address,
                    state,
                    user_id,
                    profiles ( full_name, phone )
                )
            `)
            .eq("id", request_id)
            .single();

        if (reqErr || !request) {
            console.error("Blood request lookup error:", reqErr?.message);

            return jsonResponse(
                { error: "Request not found" },
                404
            );
        }

        const hc = request.health_centres;

        const compatible =
            COMPATIBLE[request.blood_type_needed] ?? [];

        if (!compatible.length) {
            return jsonResponse(
                { error: "Unsupported blood type." },
                400
            );
        }

        // ── FIND NEARBY COMPATIBLE DONORS ──────────────────

        const { data: donors, error: donorErr } = await supabase.rpc(
            "nearby_donors",
            {
                req_lat: request.latitude,
                req_lng: request.longitude,
                radius_km: request.search_radius_km ?? 20,
                b_type: compatible,
            }
        );

        if (donorErr) {
            console.error(
                "nearby_donors error:",
                donorErr.message
            );

            return jsonResponse(
                { error: "Failed to query donors" },
                500
            );
        }

        if (!donors?.length) {
            return jsonResponse({
                success: true,
                alerted: 0,
                failed: 0,
                message: `No donors found within ${
                    request.search_radius_km ?? 20
                }km`,
            });
        }

        console.log(
            `Found ${donors.length} compatible donors for request ${request_id}`
        );

        // ── CHECK EXISTING MATCHES ─────────────────────────

        const { data: existing, error: existingErr } = await supabase
            .from("matches")
            .select("donor_id")
            .eq("request_id", request_id);

        if (existingErr) {
            console.error(
                "Existing matches lookup error:",
                existingErr.message
            );

            return jsonResponse(
                { error: "Failed to check existing donor matches." },
                500
            );
        }

        const alreadyAlerted = new Set(
            (existing ?? []).map((m: { donor_id: string }) => m.donor_id)
        );

        let alertedCount = 0;
        let failedCount = 0;

        const alertDetails: Array<Record<string, unknown>> = [];

        // ── ALERT TOP 5 NEAREST DONORS ─────────────────────

        for (const donor of donors.slice(0, 5)) {

            if (alreadyAlerted.has(donor.id)) {
                console.log(
                    `Skipping donor ${donor.id}: already has a match for this request.`
                );
                continue;
            }

            // Get donor profile.
            const { data: profile, error: profileErr } = await supabase
                .from("profiles")
                .select("full_name, phone")
                .eq("id", donor.user_id)
                .single();

            if (profileErr || !profile) {
                console.error(
                    `Donor profile not found: ${donor.user_id}`,
                    profileErr?.message
                );
                continue;
            }

            // Get donor email from Supabase Auth.
            const { data: authUser, error: authErr } =
                await supabase.auth.admin.getUserById(donor.user_id);

            if (authErr) {
                console.error(
                    `Could not retrieve donor auth record: ${donor.user_id}`,
                    authErr.message
                );
                continue;
            }

            const donorEmail = authUser?.user?.email;

            if (!donorEmail) {
                console.error(`No email for donor ${donor.user_id}`);
                continue;
            }

            // Calculate match score.
            const distanceKm = Number(donor.distance_km ?? 0);
            const totalDonations = Number(donor.total_donations ?? 0);

            const score = Math.max(
                100
                - Math.round(distanceKm * 2)
                + (
                    donor.blood_type === request.blood_type_needed
                        ? 20
                        : 0
                )
                + Math.min(totalDonations * 2, 20),
                0
            );

            // Create match record to obtain the match ID for email links.
            const { data: match, error: matchErr } = await supabase
                .from("matches")
                .insert({
                    request_id: request_id,
                    donor_id: donor.id,
                    distance_km: parseFloat(distanceKm.toFixed(2)),
                    match_score: score,
                    status: "pending",
                    alerted_at: new Date().toISOString(),
                })
                .select()
                .single();

            if (matchErr || !match) {
                console.error(
                    `Could not create match for donor ${donor.id}:`,
                    matchErr?.message
                );
                continue;
            }

            // Build donor alert email.
            const { subject, html, text } = donorAlertEmail({
                donorName: profile.full_name,
                bloodType: request.blood_type_needed,
                units: request.units_needed,
                hospitalName: hc?.hospital_name ?? "Unknown Hospital",
                hospitalState: hc?.state ?? "",
                urgency: request.urgency,
                distanceKm: distanceKm,
                matchId: match.id,
                baseUrl: SUPABASE_URL,
            });

            // Send donor email.
            const emailId = await sendEmail({
                to: donorEmail,
                subject,
                html,
                text,
            });

            // Log notification in existing alerts table.
            const { error: alertLogErr } = await supabase
                .from("alerts")
                .insert({
                    match_id: match.id,
                    twilio_sid: emailId,
                    message_body: text,
                    recipient_phone: donorEmail,
                    status: emailId ? "sent" : "failed",
                    sent_at: new Date().toISOString(),
                });

            if (alertLogErr) {
                console.error(
                    `Could not log alert for match ${match.id}:`,
                    alertLogErr.message
                );
            }

            if (emailId) {
                alertedCount++;

                alertDetails.push({
                    donor: profile.full_name,
                    email: donorEmail.replace(
                        /(.{2}).*(@.*)/,
                        "$1***$2"
                    ),
                    distance: `${distanceKm.toFixed(1)}km`,
                    status: "sent",
                });

            } else {
                failedCount++;

                alertDetails.push({
                    donor: profile.full_name,
                    status: "failed",
                });
            }
        }

        console.log(
            `send-alert completed. Sent: ${alertedCount}, Failed: ${failedCount}`
        );

        // ── RETURN RESULTS ─────────────────────────────────

        return jsonResponse({
            success: true,
            alerted: alertedCount,
            failed: failedCount,
            radius: `${request.search_radius_km ?? 20}km`,
            details: alertDetails,
        });

    } catch (err: unknown) {

        const message = err instanceof Error
            ? err.message
            : String(err);

        console.error("Edge function error:", message);

        return jsonResponse(
            { error: message },
            500
        );
    }
});

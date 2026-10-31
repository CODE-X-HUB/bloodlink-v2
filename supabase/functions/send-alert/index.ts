// supabase/functions/send-alert/index.ts
// Deploy: supabase functions deploy send-alert --no-verify-jwt

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { donorAlertEmail, hcConfirmationEmail } from "./email-templates.ts";

// ── CREDENTIALS ───────────────────────────────────────────
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;
const SUPABASE_URL   = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_KEY   = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// The email address you send FROM
// Use onboarding@resend.dev for testing
// Change to your own domain email after setup
const FROM_EMAIL = Deno.env.get("FROM_EMAIL") ?? "onboarding@resend.dev";
const FROM_NAME  = "BloodLink Alert System";

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// ── BLOOD TYPE COMPATIBILITY ───────────────────────────────
const COMPATIBLE: Record<string, string[]> = {
    "A+":  ["A+","A-","O+","O-"],
    "A-":  ["A-","O-"],
    "B+":  ["B+","B-","O+","O-"],
    "B-":  ["B-","O-"],
    "AB+": ["A+","A-","B+","B-","AB+","AB-","O+","O-"],
    "AB-": ["A-","B-","AB-","O-"],
    "O+":  ["O+","O-"],
    "O-":  ["O-"],
};

// ── SEND EMAIL VIA RESEND ─────────────────────────────────
async function sendEmail(params: {
    to:      string;
    subject: string;
    html:    string;
    text:    string;
}): Promise<string | null> {
    const { to, subject, html, text } = params;

    try {
        const res = await fetch("https://api.resend.com/emails", {
            method:  "POST",
            headers: {
                "Authorization": `Bearer ${RESEND_API_KEY}`,
                "Content-Type":  "application/json",
            },
            body: JSON.stringify({
                from:     `${FROM_NAME} <${FROM_EMAIL}>`,
                to:       [to],
                subject,
                html,
                text,
            }),
        });

        const data = await res.json();

        if (data.id) {
            return data.id; // Resend email ID
        }

        console.error("Resend error:", JSON.stringify(data));
        return null;

    } catch (err: any) {
        console.error("Resend fetch error:", err.message);
        return null;
    }
}

// ── MAIN HANDLER ───────────────────────────────────────────
serve(async (req) => {
    try {
        const { request_id } = await req.json();

        if (!request_id) {
            return new Response(
                JSON.stringify({ error: "request_id required" }),
                { status: 400 }
            );
        }

        // Fetch blood request with health centre info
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
            return new Response(
                JSON.stringify({ error: "Request not found" }),
                { status: 404 }
            );
        }

        const hc         = request.health_centres;
        const compatible = COMPATIBLE[request.blood_type_needed] ?? [];

        // Find nearby compatible donors using Haversine SQL function
        const { data: donors, error: donorErr } = await supabase.rpc("nearby_donors", {
            req_lat:   request.latitude,
            req_lng:   request.longitude,
            radius_km: request.search_radius_km ?? 20,
            b_type:    compatible,
        });

        if (donorErr) {
            console.error("nearby_donors error:", donorErr.message);
            return new Response(
                JSON.stringify({ error: "Failed to query donors" }),
                { status: 500 }
            );
        }

        if (!donors?.length) {
            return new Response(
                JSON.stringify({
                    success: true,
                    alerted: 0,
                    message: `No donors found within ${request.search_radius_km ?? 20}km`,
                })
            );
        }

        // Get already-alerted donors to avoid duplicates
        const { data: existing } = await supabase
            .from("matches")
            .select("donor_id")
            .eq("request_id", request_id);

        const alreadyAlerted = new Set(
            (existing ?? []).map((m: any) => m.donor_id)
        );

        let alertedCount = 0;
        let failedCount  = 0;
        const alertDetails: any[] = [];

        // Alert top 5 nearest donors
        for (const donor of donors.slice(0, 5)) {
            if (alreadyAlerted.has(donor.id)) continue;

            // Get donor profile (name + email)
            const { data: profile } = await supabase
                .from("profiles")
                .select("full_name, phone")
                .eq("id", donor.user_id)
                .single();

            if (!profile) continue;

            // Get donor email from auth.users via admin client
            const { data: authUser } = await supabase.auth.admin.getUserById(donor.user_id);
            const donorEmail = authUser?.user?.email;

            if (!donorEmail) {
                console.error(`No email for donor ${donor.user_id}`);
                continue;
            }

            // Calculate match score
            const score = Math.max(
                100
                - Math.round(donor.distance_km * 2)
                + (donor.blood_type === request.blood_type_needed ? 20 : 0)
                + Math.min(donor.total_donations * 2, 20),
                0
            );

            // Create match record first to get the match ID for links
            const { data: match, error: matchErr } = await supabase
                .from("matches")
                .insert({
                    request_id:  request_id,
                    donor_id:    donor.id,
                    distance_km: parseFloat(donor.distance_km.toFixed(2)),
                    match_score: score,
                    status:      "pending",
                    alerted_at:  new Date().toISOString(),
                })
                .select()
                .single();

            if (matchErr || !match) continue;

            // Build the donor alert email
            const { subject, html, text } = donorAlertEmail({
                donorName:     profile.full_name,
                bloodType:     request.blood_type_needed,
                units:         request.units_needed,
                hospitalName:  hc?.hospital_name ?? "Unknown Hospital",
                hospitalState: hc?.state ?? "",
                urgency:       request.urgency,
                distanceKm:    donor.distance_km,
                matchId:       match.id,
                baseUrl:       SUPABASE_URL,
            });

            // Send email
            const emailId = await sendEmail({
                to: donorEmail,
                subject,
                html,
                text,
            });

            // Log to alerts table
            await supabase.from("alerts").insert({
                match_id:        match.id,
                twilio_sid:      emailId,       // reusing column for email ID
                message_body:    text,          // store plain text version
                recipient_phone: donorEmail,    // reusing column for email address
                status:          emailId ? "sent" : "failed",
                sent_at:         new Date().toISOString(),
            });

            if (emailId) {
                alertedCount++;
                alertDetails.push({
                    donor:    profile.full_name,
                    email:    donorEmail.replace(/(.{2}).*(@.*)/, "$1***$2"),
                    distance: `${donor.distance_km.toFixed(1)}km`,
                    status:   "sent",
                });
            } else {
                failedCount++;
                alertDetails.push({
                    donor:  profile.full_name,
                    status: "failed",
                });
            }
        }

        return new Response(
            JSON.stringify({
                success: true,
                alerted: alertedCount,
                failed:  failedCount,
                radius:  `${request.search_radius_km ?? 20}km`,
                details: alertDetails,
            }),
            { headers: { "Content-Type": "application/json" } }
        );

    } catch (err: any) {
        console.error("Edge function error:", err.message);
        return new Response(
            JSON.stringify({ error: err.message }),
            { status: 500, headers: { "Content-Type": "application/json" } }
        );
    }
});

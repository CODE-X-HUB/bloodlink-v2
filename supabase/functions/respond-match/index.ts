// supabase/functions/respond-match/index.ts
// Handles donor Accept / Decline clicks from email buttons
// Deploy: supabase functions deploy respond-match --no-verify-jwt

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { donorResponseEmail, hcConfirmationEmail } from "../send-alert/email-templates.ts";

// ── CREDENTIALS ───────────────────────────────────────────
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;
const SUPABASE_URL   = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_KEY   = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const FROM_EMAIL     = Deno.env.get("FROM_EMAIL") ?? "onboarding@resend.dev";
const FROM_NAME      = "BloodLink Alert System";

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// ── SEND EMAIL ─────────────────────────────────────────────
async function sendEmail(to: string, subject: string, html: string, text: string) {
    await fetch("https://api.resend.com/emails", {
        method:  "POST",
        headers: {
            "Authorization": `Bearer ${RESEND_API_KEY}`,
            "Content-Type":  "application/json",
        },
        body: JSON.stringify({
            from:    `${FROM_NAME} <${FROM_EMAIL}>`,
            to:      [to],
            subject,
            html,
            text,
        }),
    });
}

// ── HTML RESPONSE PAGES ───────────────────────────────────
function successPage(title: string, message: string, color: string): string {
    return `
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<title>${title} — BloodLink</title>
<style>
    * { margin:0; padding:0; box-sizing:border-box; }
    body {
        font-family:'Helvetica Neue',Arial,sans-serif;
        background:#f4f6f9;
        min-height:100vh;
        display:flex;
        align-items:center;
        justify-content:center;
        padding:20px;
    }
    .card {
        background:#fff;
        border-radius:16px;
        padding:48px 40px;
        text-align:center;
        max-width:440px;
        width:100%;
        box-shadow:0 4px 24px rgba(0,0,0,.08);
    }
    .icon { font-size:60px; margin-bottom:20px; }
    .brand {
        font-size:13px;
        font-weight:700;
        color:#94a3b8;
        letter-spacing:2px;
        margin-bottom:16px;
    }
    h1 { font-size:24px; color:#0f172a; margin-bottom:12px; }
    p  { font-size:15px; color:#64748b; line-height:1.6; margin-bottom:24px; }
    .badge {
        display:inline-block;
        background:${color}15;
        color:${color};
        border:1px solid ${color}40;
        padding:6px 18px;
        border-radius:20px;
        font-size:13px;
        font-weight:600;
    }
</style>
</head>
<body>
<div class="card">
    <div class="brand">🩸 BLOODLINK</div>
    <div class="icon">${color === '#16a34a' ? '✅' : color === '#dc2626' ? '❌' : '📋'}</div>
    <h1>${title}</h1>
    <p>${message}</p>
    <span class="badge">Response Recorded</span>
</div>
</body>
</html>`;
}

function errorPage(message: string): string {
    return `
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<title>Error — BloodLink</title>
<style>
    body { font-family:Arial,sans-serif; background:#f4f6f9; display:flex;
        align-items:center; justify-content:center; min-height:100vh; }
    .card { background:#fff; border-radius:16px; padding:40px;
        text-align:center; max-width:400px; box-shadow:0 4px 24px rgba(0,0,0,.08); }
    h1 { color:#dc2626; margin-bottom:12px; }
    p  { color:#64748b; }
</style>
</head>
<body>
<div class="card">
    <div style="font-size:48px;margin-bottom:16px">❌</div>
    <h1>Something went wrong</h1>
    <p>${message}</p>
</div>
</body>
</html>`;
}

// ── MAIN HANDLER ───────────────────────────────────────────
serve(async (req) => {
    try {
        const url      = new URL(req.url);
        const matchId  = url.searchParams.get("match_id");
        const action   = url.searchParams.get("action"); // "accepted" or "declined"

        // Validate params
        if (!matchId || !action) {
            return new Response(
                errorPage("Invalid link. Missing match ID or action."),
                { status: 400, headers: { "Content-Type": "text/html" } }
            );
        }

        if (!["accepted", "declined"].includes(action)) {
            return new Response(
                errorPage("Invalid action. Must be accepted or declined."),
                { status: 400, headers: { "Content-Type": "text/html" } }
            );
        }

        // Load the match with all related data
        const { data: match, error: matchErr } = await supabase
            .from("matches")
            .select(`
                *,
                donors (
                    id,
                    blood_type,
                    user_id,
                    total_donations
                ),
                blood_requests (
                    id,
                    blood_type_needed,
                    units_needed,
                    urgency,
                    status,
                    health_centre_id,
                    health_centres (
                        hospital_name,
                        state,
                        user_id,
                        profiles ( full_name )
                    )
                )
            `)
            .eq("id", matchId)
            .single();

        if (matchErr || !match) {
            return new Response(
                errorPage("This link is invalid or has expired."),
                { status: 404, headers: { "Content-Type": "text/html" } }
            );
        }

        // Check if match was already responded to
        if (match.status !== "pending") {
            const alreadyMsg = match.status === "accepted"
                ? "You already accepted this request. Please head to the hospital."
                : "You already declined this request. Thank you.";

            return new Response(
                successPage(
                    "Already Responded",
                    alreadyMsg,
                    match.status === "accepted" ? "#16a34a" : "#64748b"
                ),
                { headers: { "Content-Type": "text/html" } }
            );
        }

        // Check if the blood request is still open/matchable
        const req_data = match.blood_requests;
        if (!["open", "matched"].includes(req_data?.status ?? "")) {
            return new Response(
                successPage(
                    "Request No Longer Available",
                    "This blood request has already been fulfilled or cancelled. Thank you for your willingness to help.",
                    "#64748b"
                ),
                { headers: { "Content-Type": "text/html" } }
            );
        }

        const hc     = req_data?.health_centres;
        const donor  = match.donors;

        // ── UPDATE MATCH STATUS ────────────────────────────
        await supabase.from("matches")
            .update({
                status:       action,
                responded_at: new Date().toISOString(),
            })
            .eq("id", matchId);

        // ── IF ACCEPTED ────────────────────────────────────
        if (action === "accepted") {
            // Update request status to matched
            await supabase.from("blood_requests")
                .update({ status: "matched" })
                .eq("id", req_data.id);

            // Mark donor as unavailable
            await supabase.from("donors")
                .update({ is_available: false })
                .eq("id", donor.id);

            // Expire all other pending matches for this request
            await supabase.from("matches")
                .update({ status: "expired" })
                .eq("request_id", req_data.id)
                .eq("status", "pending")
                .neq("id", matchId);

            // Get donor email to send confirmation
            const { data: donorAuth } = await supabase.auth.admin.getUserById(donor.user_id);
            const donorEmail = donorAuth?.user?.email;

            // Get HC email to send confirmation
            const { data: hcAuth } = await supabase.auth.admin.getUserById(hc?.user_id ?? "");
            const hcEmail = hcAuth?.user?.email;

            // Send confirmation email to donor
            if (donorEmail) {
                const { subject, html, text } = donorResponseEmail({
                    donorName:    donor.profiles?.full_name ?? "Donor",
                    action:       "accepted",
                    hospitalName: hc?.hospital_name ?? "the hospital",
                });
                await sendEmail(donorEmail, subject, html, text);
            }

            // Send confirmation email to health centre
            if (hcEmail) {
                // Get donor name from profiles
                const { data: donorProfile } = await supabase
                    .from("profiles")
                    .select("full_name")
                    .eq("id", donor.user_id)
                    .single();

                const { subject, html, text } = hcConfirmationEmail({
                    hcContactName: hc?.profiles?.full_name ?? "Team",
                    hospitalName:  hc?.hospital_name ?? "Your Facility",
                    donorName:     donorProfile?.full_name ?? "A donor",
                    bloodType:     req_data.blood_type_needed,
                    units:         req_data.units_needed,
                    requestId:     req_data.id,
                });
                await sendEmail(hcEmail, subject, html, text);
            }

            // Return success page to donor
            return new Response(
                successPage(
                    "Thank You for Accepting!",
                    `You have accepted the blood donation request at <strong>${hc?.hospital_name}</strong>. Please head there as soon as possible. You are saving a life! 🩸`,
                    "#16a34a"
                ),
                { headers: { "Content-Type": "text/html" } }
            );
        }

        // ── IF DECLINED ────────────────────────────────────
        if (action === "declined") {
            // Get donor email to send confirmation
            const { data: donorAuth } = await supabase.auth.admin.getUserById(donor.user_id);
            const donorEmail = donorAuth?.user?.email;

            if (donorEmail) {
                const { subject, html, text } = donorResponseEmail({
                    donorName:    donor.profiles?.full_name ?? "Donor",
                    action:       "declined",
                    hospitalName: hc?.hospital_name ?? "the hospital",
                });
                await sendEmail(donorEmail, subject, html, text);
            }

            return new Response(
                successPage(
                    "Response Recorded",
                    "You have declined this request. We will continue searching for another available donor. Thank you for being a registered BloodLink donor.",
                    "#64748b"
                ),
                { headers: { "Content-Type": "text/html" } }
            );
        }

        // Fallback
        return new Response(
            errorPage("Unknown action."),
            { status: 400, headers: { "Content-Type": "text/html" } }
        );

    } catch (err: any) {
        console.error("respond-match error:", err.message);
        return new Response(
            errorPage("An unexpected error occurred. Please try again."),
            { status: 500, headers: { "Content-Type": "text/html" } }
        );
    }
});

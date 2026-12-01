
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { donorAlertEmail } from "./email-templates.ts";

// ── CORS CONFIGURATION ─────────────────────────────────────

const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
        "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// ── JSON RESPONSE HELPER ───────────────────────────────────

function jsonResponse(data: unknown, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
        },
    });
}

// ── CREDENTIALS ────────────────────────────────────────────

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const FROM_EMAIL =
    Deno.env.get("FROM_EMAIL") ?? "onboarding@resend.dev";

const FROM_NAME = "BloodLink Alert System";

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// ── BLOOD TYPE COMPATIBILITY ───────────────────────────────

const COMPATIBLE: Record<string, string[]> = {
    "A+": ["A+", "A-", "O+", "O-"],
    "A-": ["A-", "O-"],
    "B+": ["B+", "B-", "O+", "O-"],
    "B-": ["B-", "O-"],
    "AB+": ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"],
    "AB-": ["A-", "B-", "AB-", "O-"],
    "O+": ["O+", "O-"],
    "O-": ["O-"],
};

// ── SEND EMAIL VIA RESEND ──────────────────────────────────

async function sendEmail(params: {
    to: string;
    subject: string;
    html: string;
    text: string;
}): Promise<string | null> {
    const { to, subject, html, text } = params;

    if (!RESEND_API_KEY) {
        console.error("RESEND_API_KEY is missing");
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

        const data = await res.json();

        if (!res.ok || !data.id) {
            console.error(
                "Resend delivery error:",
                JSON.stringify(data)
            );
            return null;
        }

        console.log("Resend accepted email:", data.id);
        return data.id;

    } catch (err) {
        console.error("Resend fetch error:", err);
        return null;
    }
}

// ── MAIN HANDLER ───────────────────────────────────────────

serve(async (req: Request): Promise<Response> => {

    // Handle browser CORS preflight requests
    if (req.method === "OPTIONS") {
        return new Response("ok", {
            status: 200,
            headers: corsHeaders,
        });
    }

    if (req.method !== "POST") {
        return jsonResponse(
            { error: "Method not allowed" },
            405
        );
    }

    try {

        // Read request body safely
        let body;

        try {
            body = await req.json();
        } catch {
            return jsonResponse(
                { error: "Invalid or empty JSON request body" },
                400
            );
        }

        const { request_id } = body;

        if (!request_id) {
            return jsonResponse(
                { error: "request_id required" },
                400
            );
        }

        // Fetch blood request with healthcare centre information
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
            console.error("Blood request error:", reqErr?.message);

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
                { error: "Invalid or unsupported blood type" },
                400
            );
        }

        // Find nearby compatible donors
        const { data: donors, error: donorErr } =
            await supabase.rpc("nearby_donors", {
                req_lat: request.latitude,
                req_lng: request.longitude,
                radius_km: request.search_radius_km ?? 20,
                b_type: compatible,
            });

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

        // Get previously matched donors
        const { data: existing, error: existingErr } =
            await supabase
                .from("matches")
                .select("donor_id")
                .eq("request_id", request_id);

        if (existingErr) {
            console.error(
                "Existing matches error:",
                existingErr.message
            );

            return jsonResponse(
                { error: "Failed to check existing matches" },
                500
            );
        }

        const alreadyAlerted = new Set(
            (existing ?? []).map((m: any) => m.donor_id)
        );

        let alertedCount = 0;
        let failedCount = 0;

        const alertDetails: any[] = [];

        // Alert the top 5 nearest donors
        for (const donor of donors.slice(0, 5)) {

            if (alreadyAlerted.has(donor.id)) {
                continue;
            }

            // Get donor profile
            const { data: profile, error: profileErr } =
                await supabase
                    .from("profiles")
                    .select("full_name, phone")
                    .eq("id", donor.user_id)
                    .single();

            if (profileErr || !profile) {
                console.error(
                    "Donor profile unavailable:",
                    donor.id
                );
                continue;
            }

            // Get donor email
            const { data: authUser, error: authErr } =
                await supabase.auth.admin.getUserById(
                    donor.user_id
                );

            const donorEmail = authUser?.user?.email;

            if (authErr || !donorEmail) {
                console.error(
                    "Donor email unavailable:",
                    donor.user_id
                );
                continue;
            }

            // Calculate match score
            const score = Math.max(
                100
                - Math.round(donor.distance_km * 2)
                + (
                    donor.blood_type === request.blood_type_needed
                        ? 20
                        : 0
                )
                + Math.min(donor.total_donations * 2, 20),
                0
            );

            // Create match record
            const { data: match, error: matchErr } =
                await supabase
                    .from("matches")
                    .insert({
                        request_id: request_id,
                        donor_id: donor.id,
                        distance_km: parseFloat(
                            donor.distance_km.toFixed(2)
                        ),
                        match_score: score,
                        status: "pending",
                        alerted_at: new Date().toISOString(),
                    })
                    .select()
                    .single();

            if (matchErr || !match) {
                console.error(
                    "Match creation error:",
                    matchErr?.message
                );
                failedCount++;
                continue;
            }

            // Build donor email
            const { subject, html, text } = donorAlertEmail({
                donorName: profile.full_name,
                bloodType: request.blood_type_needed,
                units: request.units_needed,
                hospitalName:
                    hc?.hospital_name ?? "Unknown Hospital",
                hospitalState: hc?.state ?? "",
                urgency: request.urgency,
                distanceKm: donor.distance_km,
                matchId: match.id,
                baseUrl: SUPABASE_URL,
            });

            // Send email
            const emailId = await sendEmail({
                to: donorEmail,
                subject,
                html,
                text,
            });

            // Record notification
            const { error: alertErr } = await supabase
                .from("alerts")
                .insert({
                    match_id: match.id,
                    twilio_sid: emailId,
                    message_body: text,
                    recipient_phone: donorEmail,
                    status: emailId ? "sent" : "failed",
                    sent_at: new Date().toISOString(),
                });

            if (alertErr) {
                console.error(
                    "Alert logging error:",
                    alertErr.message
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
                    distance:
                        `${donor.distance_km.toFixed(1)}km`,
                    status: "sent",
                    email_id: emailId,
                });

            } else {
                failedCount++;

                alertDetails.push({
                    donor: profile.full_name,
                    status: "failed",
                });
            }
        }

        // Return successful result
        return jsonResponse({
            success: true,
            alerted: alertedCount,
            failed: failedCount,
            radius: `${request.search_radius_km ?? 20}km`,
            details: alertDetails,
        });

    } catch (err) {
        console.error("Edge function error:", err);

        return jsonResponse(
            {
                error: err instanceof Error
                    ? err.message
                    : "Unexpected server error",
            },
            500
        );
    }
});

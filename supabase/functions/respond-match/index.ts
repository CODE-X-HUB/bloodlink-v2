
// supabase/functions/respond-match/index.ts
// Handles donor Accept / Decline confirmations from email links.
// Deploy: supabase functions deploy respond-match --no-verify-jwt

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  donorResponseEmail,
  hcConfirmationEmail,
} from "../send-alert/email-templates.ts";

// ── CREDENTIALS ─────────────────────────────────────────────

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const FROM_EMAIL = Deno.env.get("FROM_EMAIL") ?? "onboarding@resend.dev";
const FROM_NAME = "BloodLink Alert System";

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// ── HELPERS ─────────────────────────────────────────────────

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[char];
  });
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function sendEmail(
  to: string,
  subject: string,
  html: string,
  text: string,
): Promise<void> {
  if (!RESEND_API_KEY) {
    throw new Error("RESEND_API_KEY is not configured.");
  }

  const response = await fetch("https://api.resend.com/emails", {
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

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Resend failed (${response.status}): ${errorBody}`);
  }
}

// An email link opens this page first.
// The donor must deliberately submit the confirmation form.
function confirmationPage(matchId: string, action: string): string {
  const isAccept = action === "accepted";
  const title = isAccept ? "Confirm Your Acceptance" : "Confirm Your Response";
  const message = isAccept
    ? "Are you sure you want to accept this blood donation request? Please confirm below."
    : "Are you sure you want to decline this blood donation request? Please confirm below.";
  const buttonText = isAccept ? "Yes, Accept Request" : "Yes, Decline Request";
  const color = isAccept ? "#16a34a" : "#dc2626";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>${title} — BloodLink</title>
<style>
*{box-sizing:border-box}
body{font-family:Arial,sans-serif;background:#f4f6f9;min-height:100vh;
display:flex;align-items:center;justify-content:center;padding:20px;margin:0}
.card{background:#fff;border-radius:16px;padding:40px 28px;text-align:center;
max-width:440px;width:100%;box-shadow:0 4px 24px rgba(0,0,0,.08)}
.brand{font-size:13px;font-weight:bold;color:#94a3b8;letter-spacing:2px;margin-bottom:20px}
h1{font-size:24px;color:#0f172a;margin-bottom:12px}
p{font-size:15px;color:#64748b;line-height:1.6;margin-bottom:26px}
button{background:${color};color:#fff;border:0;border-radius:8px;padding:14px 22px;
font-size:15px;font-weight:bold;cursor:pointer;width:100%}
button:hover{opacity:.9}
</style>
</head>
<body>
<div class="card">
<div class="brand">🩸 BLOODLINK</div>
<h1>${title}</h1>
<p>${message}</p>
<form method="POST">
<input type="hidden" name="match_id" value="${escapeHtml(matchId)}"/>
<input type="hidden" name="action" value="${escapeHtml(action)}"/>
<button type="submit">${buttonText}</button>
</form>
</div>
</body>
</html>`;
}

function successPage(title: string, message: string, color: string): string {
  const safeTitle = escapeHtml(title);
  const safeMessage = escapeHtml(message);
  const safeColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#64748b";
  const icon = safeColor === "#16a34a" ? "✅" : safeColor === "#dc2626" ? "❌" : "📋";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<title>${safeTitle} — BloodLink</title>
<style>
*{box-sizing:border-box}
body{font-family:Arial,sans-serif;background:#f4f6f9;min-height:100vh;
display:flex;align-items:center;justify-content:center;padding:20px;margin:0}
.card{background:#fff;border-radius:16px;padding:40px 28px;text-align:center;
max-width:440px;width:100%;box-shadow:0 4px 24px rgba(0,0,0,.08)}
.brand{font-size:13px;font-weight:bold;color:#94a3b8;letter-spacing:2px;margin-bottom:20px}
.icon{font-size:52px;margin-bottom:16px}
h1{font-size:24px;color:#0f172a;margin-bottom:12px}
p{font-size:15px;color:#64748b;line-height:1.6;margin-bottom:24px}
.badge{display:inline-block;background:${safeColor}15;color:${safeColor};
border:1px solid ${safeColor}40;padding:7px 18px;border-radius:20px;
font-size:13px;font-weight:600}
</style>
</head>
<body>
<div class="card">
<div class="brand">🩸 BLOODLINK</div>
<div class="icon">${icon}</div>
<h1>${safeTitle}</h1>
<p>${safeMessage}</p>
<span class="badge">Response Recorded</span>
</div>
</body>
</html>`;
}

function errorPage(message: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<title>Error — BloodLink</title>
<style>
body{font-family:Arial,sans-serif;background:#f4f6f9;display:flex;
align-items:center;justify-content:center;min-height:100vh;padding:20px;margin:0}
.card{background:#fff;border-radius:16px;padding:40px;text-align:center;
max-width:400px;width:100%;box-shadow:0 4px 24px rgba(0,0,0,.08)}
h1{color:#dc2626;margin-bottom:12px}
p{color:#64748b;line-height:1.6}
</style>
</head>
<body>
<div class="card">
<div style="font-size:48px;margin-bottom:16px">❌</div>
<h1>Something went wrong</h1>
<p>${escapeHtml(message)}</p>
</div>
</body>
</html>`;
}

// ── MAIN HANDLER ────────────────────────────────────────────

serve(async (req: Request): Promise<Response> => {
  try {
    if (req.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
        },
      });
    }

    if (!["GET", "POST"].includes(req.method)) {
      return htmlResponse(errorPage("Method not allowed."), 405);
    }

    const url = new URL(req.url);
    let matchId = url.searchParams.get("match_id");
    let action = url.searchParams.get("action");

    // GET opens the confirmation page.
    // POST is required to actually record the donor's response.
    if (req.method === "POST") {
      const form = await req.formData();
      matchId = String(form.get("match_id") ?? "");
      action = String(form.get("action") ?? "");
    }

    if (!matchId || !action) {
      return htmlResponse(
        errorPage("Invalid link. Missing match ID or action."),
        400,
      );
    }

    if (!["accepted", "declined"].includes(action)) {
      return htmlResponse(
        errorPage("Invalid action. Must be accepted or declined."),
        400,
      );
    }

    // Load the match and related records.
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
      console.error("Match lookup failed:", matchErr?.message);
      return htmlResponse(
        errorPage("This link is invalid or has expired."),
        404,
      );
    }

    // A previously handled response must not be processed again.
    if (match.status !== "pending") {
      const alreadyMessage = match.status === "accepted"
        ? "You already accepted this request. Please contact the hospital if you need further instructions."
        : match.status === "declined"
        ? "You already declined this request. Thank you."
        : "This request is no longer available.";

      return htmlResponse(
        successPage(
          "Already Responded",
          alreadyMessage,
          match.status === "accepted" ? "#16a34a" : "#64748b",
        ),
      );
    }

    const requestData = match.blood_requests;
    const donor = match.donors;
    const hc = requestData?.health_centres;

    if (!requestData || !donor) {
      return htmlResponse(
        errorPage("The donor or blood request information could not be found."),
        404,
      );
    }

    if (!["open", "matched"].includes(requestData.status ?? "")) {
      return htmlResponse(
        successPage(
          "Request No Longer Available",
          "This blood request has already been fulfilled or cancelled. Thank you for your willingness to help.",
          "#64748b",
        ),
      );
    }

    // GET only displays the confirmation page. It does not update the database.
    if (req.method === "GET") {
      return htmlResponse(confirmationPage(matchId, action));
    }

    // Claim this particular pending match once.
    const { data: claimedMatch, error: claimError } = await supabase
      .from("matches")
      .update({
        status: action,
        responded_at: new Date().toISOString(),
      })
      .eq("id", matchId)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();

    if (claimError) {
      throw new Error(`Could not record donor response: ${claimError.message}`);
    }

    if (!claimedMatch) {
      return htmlResponse(
        successPage(
          "Already Responded",
          "This match has already been responded to or is no longer available.",
          "#64748b",
        ),
      );
    }

    // Retrieve the donor's profile name.
    const { data: donorProfile, error: donorProfileError } = await supabase
      .from("profiles")
      .select("full_name")
      .eq("id", donor.user_id)
      .maybeSingle();

    if (donorProfileError) {
      console.error("Could not retrieve donor profile:", donorProfileError.message);
    }

    const donorName = donorProfile?.full_name ?? "Donor";
    const hospitalName = hc?.hospital_name ?? "the hospital";

    // ── IF ACCEPTED ─────────────────────────────────────────

    if (action === "accepted") {
      const { error: requestUpdateError } = await supabase
        .from("blood_requests")
        .update({ status: "matched" })
        .eq("id", requestData.id);

      if (requestUpdateError) {
        throw new Error(`Could not update blood request: ${requestUpdateError.message}`);
      }

      const { error: donorUpdateError } = await supabase
        .from("donors")
        .update({ is_available: false })
        .eq("id", donor.id);

      if (donorUpdateError) {
        throw new Error(`Could not update donor availability: ${donorUpdateError.message}`);
      }

      const { error: expireError } = await supabase
        .from("matches")
        .update({ status: "expired" })
        .eq("request_id", requestData.id)
        .eq("status", "pending")
        .neq("id", matchId);

      if (expireError) {
        throw new Error(`Could not expire other matches: ${expireError.message}`);
      }

      // Get donor and healthcare centre email addresses.
      const { data: donorAuth, error: donorAuthError } =
        await supabase.auth.admin.getUserById(donor.user_id);

      if (donorAuthError) {
        console.error("Could not retrieve donor email:", donorAuthError.message);
      }

      const donorEmail = donorAuth?.user?.email;

      const { data: hcAuth, error: hcAuthError } =
        await supabase.auth.admin.getUserById(hc?.user_id ?? "");

      if (hcAuthError) {
        console.error("Could not retrieve healthcare centre email:", hcAuthError.message);
      }

      const hcEmail = hcAuth?.user?.email;

      // Send donor confirmation email.
      if (donorEmail) {
        try {
          const { subject, html, text } = donorResponseEmail({
            donorName,
            action: "accepted",
            hospitalName,
          });

          await sendEmail(donorEmail, subject, html, text);
        } catch (emailError) {
          console.error("Donor confirmation email failed:", emailError);
        }
      }

      // Send healthcare centre confirmation email.
      if (hcEmail) {
        try {
          const { subject, html, text } = hcConfirmationEmail({
            hcContactName: hc?.profiles?.full_name ?? "Team",
            hospitalName: hc?.hospital_name ?? "Your Facility",
            donorName,
            bloodType: requestData.blood_type_needed,
            units: requestData.units_needed,
            requestId: requestData.id,
          });

          await sendEmail(hcEmail, subject, html, text);
        } catch (emailError) {
          console.error("Healthcare centre confirmation email failed:", emailError);
        }
      }

      return htmlResponse(
        successPage(
          "Thank You for Accepting!",
          `You have accepted the blood donation request at ${hospitalName}. Please contact the hospital and follow its instructions. You are helping save a life!`,
          "#16a34a",
        ),
      );
    }

    // ── IF DECLINED ─────────────────────────────────────────

    if (action === "declined") {
      const { data: donorAuth, error: donorAuthError } =
        await supabase.auth.admin.getUserById(donor.user_id);

      if (donorAuthError) {
        console.error("Could not retrieve donor email:", donorAuthError.message);
      }

      const donorEmail = donorAuth?.user?.email;

      if (donorEmail) {
        try {
          const { subject, html, text } = donorResponseEmail({
            donorName,
            action: "declined",
            hospitalName,
          });

          await sendEmail(donorEmail, subject, html, text);
        } catch (emailError) {
          console.error("Donor decline confirmation email failed:", emailError);
        }
      }

      return htmlResponse(
        successPage(
          "Response Recorded",
          "You have declined this request. We will continue searching for another available donor. Thank you for being a registered BloodLink donor.",
          "#64748b",
        ),
      );
    }

    return htmlResponse(errorPage("Unknown action."), 400);
  } catch (err) {
    console.error("respond-match error:", err);

    return htmlResponse(
      errorPage("An unexpected error occurred. Please try again or contact support."),
      500,
    );
  }
});

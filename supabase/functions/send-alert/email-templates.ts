// supabase/functions/send-alert/email-templates.ts
// HTML email templates for BloodLink alert system

// ── DONOR ALERT EMAIL ─────────────────────────────────────
export function donorAlertEmail(params: {
    donorName:     string;
    bloodType:     string;
    units:         number;
    hospitalName:  string;
    hospitalState: string;
    urgency:       string;
    distanceKm:    number;
    matchId:       string;
    baseUrl:       string;
}): { subject: string; html: string; text: string } {

    const {
        donorName, bloodType, units,
        hospitalName, hospitalState,
        urgency, distanceKm, matchId, baseUrl,
    } = params;

    const urgencyMap: Record<string, { label: string; color: string; icon: string; opening: string }> = {
        critical: {
            label:   "CRITICAL",
            color:   "#dc2626",
            icon:    "🚨",
            opening: "An emergency blood donation is urgently required.",
        },
        urgent: {
            label:   "URGENT",
            color:   "#ea580c",
            icon:    "⚠️",
            opening: "A blood donation is urgently needed near you.",
        },
        normal: {
            label:   "NEEDED",
            color:   "#16a34a",
            icon:    "📋",
            opening: "A blood donation request has been submitted near you.",
        },
    };

    const u = urgencyMap[urgency] ?? urgencyMap["urgent"];

    const distLabel = distanceKm < 1
        ? `${Math.round(distanceKm * 1000)} metres from you`
        : `~${distanceKm.toFixed(1)}km from you`;

    const acceptUrl  = `${baseUrl}/functions/v1/respond-match?match_id=${matchId}&action=accepted`;
    const declineUrl = `${baseUrl}/functions/v1/respond-match?match_id=${matchId}&action=declined`;

    const subject = `${u.icon} ${u.label} Blood Request Near You — BloodLink`;

    const html = `
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<title>BloodLink Alert</title>
</head>
<body style="margin:0;padding:0;background:#f4f6f9;font-family:'Helvetica Neue',Arial,sans-serif;">

<!-- Wrapper -->
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f9;padding:32px 0;">
<tr><td align="center">

<!-- Card -->
<table width="600" cellpadding="0" cellspacing="0"
    style="background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,.08);max-width:600px;width:100%;">

    <!-- Header -->
    <tr>
        <td style="background:${u.color};padding:28px 32px;text-align:center;">
            <div style="font-size:40px;margin-bottom:8px;">🩸</div>
            <div style="color:#ffffff;font-size:13px;font-weight:600;letter-spacing:2px;margin-bottom:4px;">
                BLOODLINK ALERT SYSTEM
            </div>
            <div style="color:#ffffff;font-size:24px;font-weight:800;letter-spacing:1px;">
                YOUR ATTENTION IS NEEDED
            </div>
        </td>
    </tr>

    <!-- Urgency Banner -->
    <tr>
        <td style="background:${u.color}15;border-bottom:3px solid ${u.color};padding:14px 32px;text-align:center;">
            <span style="background:${u.color};color:#fff;padding:5px 18px;border-radius:20px;
                font-size:12px;font-weight:700;letter-spacing:1px;">
                ${u.icon} ${u.label}
            </span>
        </td>
    </tr>

    <!-- Greeting -->
    <tr>
        <td style="padding:28px 32px 0;">
            <p style="margin:0;font-size:16px;color:#0f172a;">
                Dear <strong>${donorName}</strong>,
            </p>
            <p style="margin:10px 0 0;font-size:15px;color:#475569;line-height:1.6;">
                ${u.opening} Your blood type matches what is needed.
                Please review the details below and respond as soon as possible.
            </p>
        </td>
    </tr>

    <!-- Details Box -->
    <tr>
        <td style="padding:24px 32px;">
            <table width="100%" cellpadding="0" cellspacing="0"
                style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
                <tr>
                    <td style="padding:20px 24px;">
                        <table width="100%" cellpadding="0" cellspacing="8">
                            <tr>
                                <td style="padding:8px 0;border-bottom:1px solid #e2e8f0;">
                                    <span style="font-size:13px;color:#94a3b8;font-weight:600;">🩸 BLOOD TYPE NEEDED</span><br/>
                                    <span style="font-size:22px;font-weight:800;color:#dc2626;font-family:Georgia,serif;">
                                        ${bloodType}
                                    </span>
                                </td>
                                <td style="padding:8px 0;border-bottom:1px solid #e2e8f0;text-align:right;">
                                    <span style="font-size:13px;color:#94a3b8;font-weight:600;">🩸 UNITS NEEDED</span><br/>
                                    <span style="font-size:22px;font-weight:800;color:#0f172a;">
                                        ${units} unit${units > 1 ? 's' : ''}
                                    </span>
                                </td>
                            </tr>
                            <tr>
                                <td style="padding:12px 0 4px;" colspan="2">
                                    <table width="100%" cellpadding="0" cellspacing="0">
                                        <tr>
                                            <td style="padding:6px 0;">
                                                <span style="font-size:13px;color:#64748b;">
                                                    🏥 <strong>Hospital:</strong>
                                                    &nbsp;${hospitalName}
                                                </span>
                                            </td>
                                        </tr>
                                        <tr>
                                            <td style="padding:6px 0;">
                                                <span style="font-size:13px;color:#64748b;">
                                                    📍 <strong>Location:</strong>
                                                    &nbsp;${hospitalState}
                                                </span>
                                            </td>
                                        </tr>
                                        <tr>
                                            <td style="padding:6px 0;">
                                                <span style="font-size:13px;color:#64748b;">
                                                    ${u.icon} <strong>Status:</strong>
                                                    &nbsp;<span style="color:${u.color};font-weight:700;">${u.label}</span>
                                                </span>
                                            </td>
                                        </tr>
                                        <tr>
                                            <td style="padding:6px 0;">
                                                <span style="font-size:13px;color:#64748b;">
                                                    📏 <strong>Distance:</strong>
                                                    &nbsp;${distLabel}
                                                </span>
                                            </td>
                                        </tr>
                                    </table>
                                </td>
                            </tr>
                        </table>
                    </td>
                </tr>
            </table>
        </td>
    </tr>

    <!-- CTA Buttons -->
    <tr>
        <td style="padding:0 32px 28px;">
            <p style="margin:0 0 16px;font-size:14px;color:#475569;text-align:center;">
                Can you donate? Please respond below:
            </p>
            <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                    <td width="48%" align="center">
                        <a href="${acceptUrl}"
                            style="display:block;background:#16a34a;color:#ffffff;
                                text-decoration:none;padding:14px 24px;border-radius:10px;
                                font-size:15px;font-weight:700;text-align:center;">
                            ✅ Yes, I Can Donate
                        </a>
                    </td>
                    <td width="4%"></td>
                    <td width="48%" align="center">
                        <a href="${declineUrl}"
                            style="display:block;background:#f1f5f9;color:#64748b;
                                text-decoration:none;padding:14px 24px;border-radius:10px;
                                font-size:15px;font-weight:700;text-align:center;
                                border:1px solid #e2e8f0;">
                            ❌ I Cannot Help Now
                        </a>
                    </td>
                </tr>
            </table>
        </td>
    </tr>

    <!-- Motivational Note -->
    <tr>
        <td style="padding:0 32px 28px;">
            <table width="100%" cellpadding="0" cellspacing="0"
                style="background:#fef2f2;border:1px solid #fecaca;border-radius:10px;">
                <tr>
                    <td style="padding:16px 20px;text-align:center;">
                        <p style="margin:0;font-size:14px;color:#dc2626;font-weight:600;">
                            Every second counts. You could save a life today. 🩸
                        </p>
                    </td>
                </tr>
            </table>
        </td>
    </tr>

    <!-- Footer -->
    <tr>
        <td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:20px 32px;text-align:center;">
            <p style="margin:0;font-size:12px;color:#94a3b8;">
                This alert was sent by <strong>BloodLink</strong> — Community Blood Donor Matching System<br/>
                You received this because you registered as a blood donor matching this request.<br/>
                <span style="color:#cbd5e1;">Ref: ${matchId.slice(0,8).toUpperCase()}</span>
            </p>
        </td>
    </tr>

</table>
<!-- End Card -->

</td></tr>
</table>
<!-- End Wrapper -->

</body>
</html>`;

    // Plain text fallback
    const text = `
YOUR ATTENTION IS NEEDED
${u.opening}

Dear ${donorName},

Blood Type Needed : ${bloodType}
Units Needed      : ${units} unit${units > 1 ? 's' : ''}
Hospital          : ${hospitalName}
Location          : ${hospitalState}
Status            : ${u.label}
Distance          : ${distLabel}

To ACCEPT this request visit:
${acceptUrl}

To DECLINE this request visit:
${declineUrl}

Every second counts. You could save a life.

Ref: ${matchId.slice(0,8).toUpperCase()}
— BloodLink Alert System
`.trim();

    return { subject, html, text };
}


// ── HC CONFIRMATION EMAIL ──────────────────────────────────
export function hcConfirmationEmail(params: {
    hcContactName: string;
    hospitalName:  string;
    donorName:     string;
    bloodType:     string;
    units:         number;
    requestId:     string;
}): { subject: string; html: string; text: string } {

    const { hcContactName, hospitalName, donorName, bloodType, units, requestId } = params;

    const subject = `✅ Donor Matched — BloodLink`;

    const html = `
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<title>Donor Matched</title>
</head>
<body style="margin:0;padding:0;background:#f4f6f9;font-family:'Helvetica Neue',Arial,sans-serif;">

<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f9;padding:32px 0;">
<tr><td align="center">

<table width="600" cellpadding="0" cellspacing="0"
    style="background:#ffffff;border-radius:16px;overflow:hidden;
        box-shadow:0 4px 24px rgba(0,0,0,.08);max-width:600px;width:100%;">

    <!-- Header -->
    <tr>
        <td style="background:#16a34a;padding:28px 32px;text-align:center;">
            <div style="font-size:40px;margin-bottom:8px;">✅</div>
            <div style="color:#ffffff;font-size:13px;font-weight:600;letter-spacing:2px;margin-bottom:4px;">
                BLOODLINK ALERT SYSTEM
            </div>
            <div style="color:#ffffff;font-size:24px;font-weight:800;">
                DONOR MATCHED
            </div>
        </td>
    </tr>

    <!-- Body -->
    <tr>
        <td style="padding:32px;">
            <p style="margin:0 0 8px;font-size:16px;color:#0f172a;">
                Dear <strong>${hcContactName}</strong>,
            </p>
            <p style="margin:0 0 24px;font-size:15px;color:#475569;line-height:1.6;">
                Great news! A blood donor has accepted your request at
                <strong>${hospitalName}</strong>. Please prepare to receive them.
            </p>

            <!-- Donor Details Box -->
            <table width="100%" cellpadding="0" cellspacing="0"
                style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;">
                <tr>
                    <td style="padding:20px 24px;">
                        <p style="margin:0 0 12px;font-size:13px;font-weight:700;
                            color:#16a34a;letter-spacing:1px;">DONOR DETAILS</p>
                        <table width="100%" cellpadding="0" cellspacing="0">
                            <tr>
                                <td style="padding:6px 0;font-size:14px;color:#374151;">
                                    👤 <strong>Donor Name:</strong> &nbsp;${donorName}
                                </td>
                            </tr>
                            <tr>
                                <td style="padding:6px 0;font-size:14px;color:#374151;">
                                    🩸 <strong>Blood Type:</strong>
                                    &nbsp;<span style="color:#dc2626;font-weight:700;font-size:16px;">
                                        ${bloodType}
                                    </span>
                                </td>
                            </tr>
                            <tr>
                                <td style="padding:6px 0;font-size:14px;color:#374151;">
                                    🩸 <strong>Units:</strong> &nbsp;${units} unit${units > 1 ? 's' : ''}
                                </td>
                            </tr>
                        </table>
                    </td>
                </tr>
            </table>

            <p style="margin:24px 0 0;font-size:14px;color:#64748b;
                background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px;">
                📋 The donor is on their way. Please ensure your team is ready to
                receive and process the donation as quickly as possible.
            </p>
        </td>
    </tr>

    <!-- Footer -->
    <tr>
        <td style="background:#f8fafc;border-top:1px solid #e2e8f0;
            padding:20px 32px;text-align:center;">
            <p style="margin:0;font-size:12px;color:#94a3b8;">
                This notification was sent by <strong>BloodLink</strong><br/>
                Community Blood Donor Matching System<br/>
                <span style="color:#cbd5e1;">Ref: ${requestId.slice(0,8).toUpperCase()}</span>
            </p>
        </td>
    </tr>

</table>
</td></tr>
</table>

</body>
</html>`;

    const text = `
DONOR MATCHED — BloodLink

Dear ${hcContactName},

A donor has accepted your blood request at ${hospitalName}.

Donor Name : ${donorName}
Blood Type : ${bloodType}
Units      : ${units} unit${units > 1 ? 's' : ''}

The donor is on their way. Please prepare to receive them.

Ref: ${requestId.slice(0,8).toUpperCase()}
— BloodLink Alert System
`.trim();

    return { subject, html, text };
}


// ── DONOR RESPONSE CONFIRMATION EMAIL ─────────────────────
export function donorResponseEmail(params: {
    donorName:    string;
    action:       string;
    hospitalName: string;
}): { subject: string; html: string; text: string } {

    const { donorName, action, hospitalName } = params;
    const accepted = action === 'accepted';

    const subject = accepted
        ? `✅ You accepted a blood donation request — BloodLink`
        : `BloodLink — Response recorded`;

    const html = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#f4f6f9;font-family:'Helvetica Neue',Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f9;padding:32px 0;">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0"
    style="background:#ffffff;border-radius:16px;overflow:hidden;
        box-shadow:0 4px 24px rgba(0,0,0,.08);max-width:600px;width:100%;">
    <tr>
        <td style="background:${accepted ? '#16a34a' : '#64748b'};padding:28px 32px;text-align:center;">
            <div style="font-size:40px;margin-bottom:8px;">${accepted ? '✅' : '📋'}</div>
            <div style="color:#ffffff;font-size:22px;font-weight:800;">
                ${accepted ? 'Thank You!' : 'Response Recorded'}
            </div>
        </td>
    </tr>
    <tr>
        <td style="padding:32px;text-align:center;">
            <p style="font-size:16px;color:#0f172a;margin:0 0 12px;">
                Dear <strong>${donorName}</strong>,
            </p>
            ${accepted ? `
            <p style="font-size:15px;color:#475569;line-height:1.6;margin:0 0 20px;">
                You have accepted the blood donation request at
                <strong>${hospitalName}</strong>.
            </p>
            <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:16px;margin-bottom:20px;">
                <p style="margin:0;font-size:14px;color:#16a34a;font-weight:600;">
                    🏥 Please head to ${hospitalName} as soon as possible.<br/>
                    Every minute matters for the patient.
                </p>
            </div>
            <p style="font-size:14px;color:#dc2626;font-weight:600;margin:0;">
                🩸 You are saving a life today. Thank you!
            </p>
            ` : `
            <p style="font-size:15px;color:#475569;line-height:1.6;margin:0;">
                You have declined this request. That is okay —
                we will continue searching for another available donor.
                Thank you for being a registered BloodLink donor.
            </p>
            `}
        </td>
    </tr>
    <tr>
        <td style="background:#f8fafc;border-top:1px solid #e2e8f0;
            padding:16px 32px;text-align:center;">
            <p style="margin:0;font-size:12px;color:#94a3b8;">
                — BloodLink Alert System
            </p>
        </td>
    </tr>
</table>
</td></tr>
</table>
</body>
</html>`;

    const text = accepted
        ? `Dear ${donorName}, you accepted the request at ${hospitalName}. Please head there immediately. Thank you!`
        : `Dear ${donorName}, your decline has been recorded. Thank you for being a BloodLink donor.`;

    return { subject, html, text };
}

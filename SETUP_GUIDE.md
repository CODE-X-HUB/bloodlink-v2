# BloodLink v3 — Setup Guide
# Stack: HTML/CSS/JS + Supabase + Twilio
# Roles: donor | health_centre | admin

## PROJECT STRUCTURE
```
bloodlink-v3/
├── index.html                         ← Landing page
├── css/style.css                      ← Light medical theme
├── js/supabase.js                     ← Supabase client + helpers
├── pages/
│   ├── login.html                     ← Single login (all roles)
│   ├── register-donor.html            ← Free donor registration
│   ├── register-hc.html               ← HC registration (needs code)
│   ├── dashboard-donor.html           ← Donor: alerts + availability
│   ├── dashboard-hc.html              ← HC: requests + tracking
│   ├── dashboard-admin.html           ← Admin: codes + management
│   ├── request.html                   ← HC: create blood request
│   └── profile.html                   ← Shared profile page
└── supabase/
    ├── schema.sql                     ← All tables + RLS + functions
    └── functions/send-alert/index.ts  ← Twilio SMS Edge Function
```

---

## PART 1 — SUPABASE SETUP

### Step 1: Create project
1. Go to https://supabase.com → New Project
2. Name: bloodlink-v3
3. Choose region close to Nigeria (eu-west-1 or me-central-1)
4. Set a strong database password → Create Project

### Step 2: Run schema
1. Supabase Dashboard → SQL Editor → New Query
2. Paste full contents of supabase/schema.sql
3. Click Run → "Success. No rows returned"

### Step 3: Get API credentials
1. Supabase → Settings → API
2. Copy: Project URL and anon/public key
3. Open js/supabase.js and replace:
   SUPABASE_URL = 'https://YOUR_PROJECT_ID.supabase.co'
   SUPABASE_KEY = 'YOUR_ANON_PUBLIC_KEY'

### Step 4: Disable email confirmation (for development)
1. Supabase → Authentication → Settings
2. Uncheck "Enable email confirmations"
3. Save (re-enable before going live)

### Step 5: Create Admin Account
1. Supabase → Authentication → Users → Add User
2. Email: admin@bloodlink.app  (or your email)
3. Password: (your strong password)
4. Copy the user's UUID shown in the users table
5. Supabase → SQL Editor → run:

INSERT INTO profiles (id, full_name, phone, role)
VALUES ('PASTE_UUID_HERE', 'BloodLink Admin', '+2340000000000', 'admin');

---

## PART 2 — TWILIO SETUP

### Step 1: Get credentials
1. console.twilio.com → Dashboard
2. Copy Account SID (AC...) and Auth Token
3. Get a phone number: Phone Numbers → Buy a Number

### Step 2: Install Supabase CLI
npm install -g supabase

### Step 3: Login and link
supabase login
supabase link --project-ref YOUR_PROJECT_ID

### Step 4: Set secrets
supabase secrets set TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxx
supabase secrets set TWILIO_AUTH_TOKEN=your_auth_token
supabase secrets set TWILIO_PHONE_NUMBER=+1234567890

### Step 5: Deploy Edge Function
supabase functions deploy send-alert --no-verify-jwt

---

## PART 3 — RUN LOCALLY

### VS Code Live Server (recommended)
1. Install "Live Server" extension in VS Code
2. Right-click index.html → Open with Live Server
3. Opens at http://127.0.0.1:5500

### XAMPP
1. Copy folder to C:/xampp/htdocs/bloodlink-v3
2. Start XAMPP → Apache
3. Open http://localhost/bloodlink-v3

---

## PART 4 — COMPLETE TEST FLOW

### Test as Admin:
1. Open site → Sign In → login with admin@bloodlink.app
2. Redirected to Admin Dashboard
3. Click "Access Codes" in sidebar
4. Fill: Hospital = "BSUTH Makurdi", State = "Benue"
5. Click "Generate Access Code"
6. Note the generated code (e.g. BL-K7M-29XP)

### Test as Health Centre:
1. Open site in incognito → Register with Code
2. Enter the generated code → Validate
3. Fill registration form → Submit
4. Login → HC Dashboard

### Test as Donor:
1. Open site in another incognito → Register as Donor
2. Select blood type O+ → Submit
3. Login → Donor Dashboard
4. Click "Update My Location" (allow GPS)
5. Toggle availability ON

### Test full flow:
1. Login as HC → New Blood Request
2. Select O+ blood type → Critical urgency
3. Click "Use My Current Location"
4. Submit → Edge Function fires → Donor gets SMS
5. Login as Donor → Dashboard → "Active Alerts" tab
6. Click Accept → HC dashboard updates to "Matched"

---

## DEPLOY TO PRODUCTION

### Frontend → Netlify
1. Go to netlify.com → Add new site
2. Drag and drop the bloodlink-v3 folder
3. Live at: bloodlink.netlify.app

### Frontend → GitHub Pages
1. Push to GitHub
2. Settings → Pages → Deploy from main

---

## COMMON ERRORS

| Error | Fix |
|-------|-----|
| "Invalid API key" | Check SUPABASE_URL and KEY in js/supabase.js |
| Redirect loop on login | Check admin profile was inserted into profiles table |
| Code not validating | Check code is uppercase; check is_used = false in DB |
| No SMS received | Check Twilio trial account number is verified |
| Edge Function 500 | Check Supabase → Functions → Logs for full error |
| "nearby_donors not found" | Re-run schema.sql in SQL editor |
| CORS error | Open via Live Server, not file:// directly |

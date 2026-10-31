// js/map.js — BloodLink v3
// Shared Leaflet.js map helper
// Import this on any page that needs a map

// ── LEAFLET CSS ────────────────────────────────────────────
// Inject Leaflet CSS into the page automatically
const leafletCSS = document.createElement('link');
leafletCSS.rel  = 'stylesheet';
leafletCSS.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
document.head.appendChild(leafletCSS);

// ── LOAD LEAFLET JS ────────────────────────────────────────
export async function loadLeaflet() {
    return new Promise((resolve) => {
        if (window.L) { resolve(window.L); return; }

        const script  = document.createElement('script');
        script.src    = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
        script.onload = () => resolve(window.L);
        document.head.appendChild(script);
    });
}

// ── CREATE MAP ─────────────────────────────────────────────
// containerId = id of the div where map renders
// center      = [lat, lng] starting position
// zoom        = zoom level (13 = street level, 15 = building level)
export async function createMap(containerId, center, zoom = 14) {
    const L   = await loadLeaflet();
    const map = L.map(containerId, {
        zoomControl:       true,
        attributionControl: true,
    }).setView(center, zoom);

    // OpenStreetMap tiles — free, no API key needed
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom:     19,
        attribution: '© OpenStreetMap contributors',
    }).addTo(map);

    return { map, L };
}

// ── DONOR MARKER ──────────────────────────────────────────
export function createDonorMarker(L, map, lat, lng) {
    const icon = L.divIcon({
        className: '',
        html: `
            <div style="
                width:44px; height:44px;
                background:#dc2626;
                border:3px solid #fff;
                border-radius:50%;
                display:flex;
                align-items:center;
                justify-content:center;
                font-size:20px;
                box-shadow:0 2px 8px rgba(220,38,38,.5);
                animation: markerPulse 2s infinite;
            ">🩸</div>`,
        iconSize:   [44, 44],
        iconAnchor: [22, 22],
    });

    return L.marker([lat, lng], { icon }).addTo(map);
}

// ── HOSPITAL MARKER ───────────────────────────────────────
export function createHospitalMarker(L, map, lat, lng, name) {
    const icon = L.divIcon({
        className: '',
        html: `
            <div style="
                width:44px; height:44px;
                background:#2563eb;
                border:3px solid #fff;
                border-radius:10px;
                display:flex;
                align-items:center;
                justify-content:center;
                font-size:20px;
                box-shadow:0 2px 8px rgba(37,99,235,.4);
            ">🏥</div>`,
        iconSize:   [44, 44],
        iconAnchor: [22, 22],
    });

    const marker = L.marker([lat, lng], { icon }).addTo(map);
    if (name) marker.bindPopup(`<strong>${name}</strong>`).openPopup();
    return marker;
}

// ── UPDATE MARKER POSITION ────────────────────────────────
export function moveMarker(marker, lat, lng) {
    marker.setLatLng([lat, lng]);
}

// ── DRAW ROUTE LINE ───────────────────────────────────────
export function drawRoute(L, map, fromLatLng, toLatLng, existingLine = null) {
    if (existingLine) map.removeLayer(existingLine);

    return L.polyline([fromLatLng, toLatLng], {
        color:     '#dc2626',
        weight:    4,
        opacity:   0.7,
        dashArray: '8, 6',
    }).addTo(map);
}

// ── FIT MAP TO SHOW BOTH MARKERS ──────────────────────────
export function fitMapToBounds(map, lat1, lng1, lat2, lng2) {
    map.fitBounds([[lat1, lng1], [lat2, lng2]], { padding: [40, 40] });
}

// ── PULSE ANIMATION CSS ───────────────────────────────────
// Injected once so donor marker pulses on HC map
const pulseStyle = document.createElement('style');
pulseStyle.textContent = `
    @keyframes markerPulse {
        0%   { box-shadow: 0 0 0 0 rgba(220,38,38,.5); }
        70%  { box-shadow: 0 0 0 14px rgba(220,38,38,0); }
        100% { box-shadow: 0 0 0 0 rgba(220,38,38,0); }
    }
`;
document.head.appendChild(pulseStyle);